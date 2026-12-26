import {
  DEMO_BUDGET_POLICY,
  evaluateSafetyGuardrail,
  RealtimeHangupRequestSchema,
  RealtimeRegisterRequestSchema,
  RealtimeSessionRequestSchema,
} from "@sightline/shared";
import type { BudgetDenialReason, BudgetGuardDO } from "../budget-guard-do.js";
import type { AppEnv } from "../env.js";
import {
  hangupRealtimeCall,
  mintRealtimeClientSecret,
  parseJsonBody,
  resolveAuth,
  WorkerApiError,
} from "../sign-speak-client.js";

function mapBudgetDenialToError(reason: BudgetDenialReason): WorkerApiError {
  switch (reason) {
    case "rpm_limit_exceeded":
      return new WorkerApiError({
        status: 429,
        code: "rate_limited",
        message: "Too many requests from this network. Please wait a moment.",
        retryAfterSec: 60,
      });
    case "ip_concurrency_limit":
      return new WorkerApiError({
        status: 429,
        code: "session_already_active",
        message: "You already have an active live session. End it or provide a BYOK key.",
        allowByok: true,
      });
    case "global_concurrency_limit":
      return new WorkerApiError({
        status: 429,
        code: "waiting_room_full",
        message:
          "All shared live demo slots (2/2) are currently active. Wait briefly, use offline exhibits, or enter your own Sign-Speak key.",
        allowByok: true,
      });
    case "ip_daily_budget_exhausted":
    case "dev_budget_exhausted":
    case "daily_budget_exhausted":
    case "account_quota_exhausted":
      return new WorkerApiError({
        status: 402,
        code: "demo_budget_exhausted",
        message:
          "Shared demo budget limit reached for this window. Free text translation stays active, or add your own Sign-Speak key (BYOK).",
        allowByok: true,
      });
  }
}

export async function handleRealtimeSession(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const body = await parseJsonBody(request);
  const parsed = RealtimeSessionRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: parsed.error.issues[0]?.message ?? "Invalid realtime session payload.",
      param: parsed.error.issues[0]?.path.join(".") || null,
    });
  }

  if (parsed.data.asrHint) {
    const guardrail = evaluateSafetyGuardrail(parsed.data.asrHint);
    if (guardrail.blocked) {
      throw new WorkerApiError({
        status: 400,
        code: "prohibited_domain",
        message: guardrail.userMessage ?? "Content violates Sign-Speak Terms §3.5.",
        param: guardrail.categories.join(","),
      });
    }
  }

  let leaseId = `byok_${crypto.randomUUID()}`;
  let ipCreditsUsed = 0;
  let ipCreditsCap: number = DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP;

  if (auth.mode === "byok") {
    const rpm = await guard.checkAndConsumeRpm(ipHash, DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT);
    if (!rpm.ok) {
      throw new WorkerApiError({
        status: 429,
        code: "rate_limited",
        message: "Request rate limit exceeded.",
        retryAfterSec: rpm.retryAfterSec,
      });
    }
  } else {
    const lease = await guard.acquireRealtimeLease({ ipHash });
    if (!lease.ok) {
      throw mapBudgetDenialToError(lease.reason);
    }
    leaseId = lease.leaseId;
    ipCreditsUsed = lease.ipCreditsUsed;
    ipCreditsCap = lease.ipCreditsCap;
  }

  try {
    const minted = await mintRealtimeClientSecret(env, auth.apiKey, parsed.data);
    return Response.json({
      clientSecret: minted.clientSecret,
      expiresAt: minted.expiresAt,
      iceServers: minted.iceServers,
      maxDurationSec: DEMO_BUDGET_POLICY.SESSION_MAX_DURATION_SEC,
      idleTimeoutSec: DEMO_BUDGET_POLICY.SESSION_IDLE_TIMEOUT_SEC,
      sessionLeaseId: leaseId,
      lockedConfig: minted.lockedConfig,
      budget: {
        ipCreditsUsed,
        ipCreditsCap,
        mode: auth.mode,
      },
      betaMode: minted.betaMode,
    });
  } catch (err) {
    if (auth.mode === "demo") {
      await guard.releaseFailedMintLease({
        leaseId,
        ipHash,
      });
    }
    throw err;
  }
}

export async function handleRealtimeRegister(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const rpm = await guard.checkAndConsumeRpm(
    ipHash,
    auth.mode === "byok" ? DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT : DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT,
  );
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many realtime registration requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }
  const body = await parseJsonBody(request);
  const parsed = RealtimeRegisterRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: parsed.error.issues[0]?.message ?? "Invalid register payload.",
      param: parsed.error.issues[0]?.path.join(".") || null,
    });
  }

  if (auth.mode === "byok") {
    if (!parsed.data.sessionLeaseId.startsWith("byok_")) {
      throw new WorkerApiError({
        status: 404,
        code: "lease_not_found",
        message: "Session lease was not found or already closed.",
      });
    }
    return Response.json({
      registered: true,
      serverKillAt: Date.now() + DEMO_BUDGET_POLICY.SERVER_KILL_ALARM_DELAY_SEC * 1000,
    });
  }

  const reg = await guard.registerRealtimeCall({
    leaseId: parsed.data.sessionLeaseId,
    ipHash,
    callId: parsed.data.callId,
  });

  if (!reg.registered) {
    if (reg.reason === "call_id_mismatch") {
      throw new WorkerApiError({
        status: 403,
        code: "call_id_mismatch",
        message: "A different callId is already bound to this session lease.",
      });
    }
    throw new WorkerApiError({
      status: 404,
      code: "lease_not_found",
      message: "Session lease was not found or already closed.",
    });
  }

  return Response.json({
    registered: true,
    serverKillAt: reg.serverKillAt,
  });
}

export async function handleRealtimeHangup(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const rpm = await guard.checkAndConsumeRpm(
    ipHash,
    auth.mode === "byok" ? DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT : DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT,
  );
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many realtime hangup requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }
  const body = await parseJsonBody(request);
  const parsed = RealtimeHangupRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: parsed.error.issues[0]?.message ?? "Invalid hangup payload.",
      param: parsed.error.issues[0]?.path.join(".") || null,
    });
  }

  if (auth.mode === "byok") {
    if (!parsed.data.sessionLeaseId.startsWith("byok_")) {
      throw new WorkerApiError({
        status: 404,
        code: "lease_not_found",
        message: "Session lease was not found or already closed.",
      });
    }
    if (parsed.data.callId) {
      await hangupRealtimeCall(env, auth.apiKey, parsed.data.callId);
    }
    return Response.json({ ended: true });
  }

  // Enforce ownership + callId match inside BudgetGuardDO BEFORE calling upstream DELETE
  const released = await guard.releaseRealtimeLease({
    leaseId: parsed.data.sessionLeaseId,
    ipHash,
    callId: parsed.data.callId,
    inputSeconds: parsed.data.reportedInputSeconds,
    slgSeconds: parsed.data.reportedSlgSeconds,
  });

  if (!released.ok) {
    if (released.reason === "call_id_mismatch") {
      throw new WorkerApiError({
        status: 403,
        code: "call_id_mismatch",
        message: "Provided callId does not match the registered session lease.",
      });
    }
    if (released.reason === "unregistered_lease_locked") {
      throw new WorkerApiError({
        status: 409,
        code: "unregistered_lease_locked",
        message:
          "Unregistered realtime lease cannot be released early before client secret expiry.",
        retryAfterSec: released.retryAfterSec ?? 60,
      });
    }
    throw new WorkerApiError({
      status: 404,
      code: "lease_not_found",
      message: "Session lease was not found or already closed.",
    });
  }

  // Hang up ONLY the server-stored lease.call_id
  if (released.callId) {
    await hangupRealtimeCall(env, auth.apiKey, released.callId);
  }

  return Response.json({ ended: true });
}
