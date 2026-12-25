import {
  ACCOUNT_LIMITS,
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  DEMO_BUDGET_POLICY,
  evaluateSafetyGuardrail,
  FeedbackRequestSchema,
  isFeedbackSourceEligible,
  TextTranslateRequestSchema,
} from "@sightline/shared";
import type { BudgetGuardDO } from "../budget-guard-do.js";
import type { AppEnv } from "../env.js";
import {
  getApiBase,
  mapUpstreamError,
  parseJsonBody,
  resolveAuth,
  WorkerApiError,
} from "../sign-speak-client.js";

/**
 * POST /api/text-translate — Unmetered ($0.00).
 * Intentionally bypasses BudgetGuardDO credit caps so multilingual translation
 * remains live even under demo budget exhaustion or upstream 402.
 */
export async function handleTextTranslate(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const body = await parseJsonBody(request);
  const rpm = await guard.checkAndConsumeRpm(ipHash, DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT);
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many translation requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const parsed = TextTranslateRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: parsed.error.issues[0]?.message ?? "Invalid text translation payload.",
      param: parsed.error.issues[0]?.path.join(".") || null,
    });
  }

  const guardrail = evaluateSafetyGuardrail(parsed.data.text);
  if (guardrail.blocked) {
    throw new WorkerApiError({
      status: 400,
      code: "prohibited_domain",
      message: guardrail.userMessage ?? "Content violates Sign-Speak Terms §3.5.",
      param: guardrail.categories.join(","),
    });
  }

  const apiBase = getApiBase(env);
  const res = await fetch(`${apiBase}/text/translations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: parsed.data.text,
      target_language: parsed.data.targetLanguage,
      ...(parsed.data.sourceLanguage ? { source_language: parsed.data.sourceLanguage } : {}),
    }),
  });

  if (!res.ok) {
    throw await mapUpstreamError(res);
  }

  const data = (await res.json()) as {
    text: string;
    source_language?: string;
    target_language?: string;
  };

  return Response.json({
    text: data.text,
    sourceLanguage: data.source_language ?? parsed.data.sourceLanguage ?? "en",
    targetLanguage: data.target_language ?? parsed.data.targetLanguage,
  });
}

/**
 * POST /api/feedback — Unmetered ($0.00), strictly scoped to SLR seg_* IDs.
 * Realtime ASR segment IDs are unsupported by Sign-Speak and rejected before upstream call.
 */
export async function handleFeedback(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const body = await parseJsonBody(request);
  const rpm = await guard.checkAndConsumeRpm(ipHash, DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT);
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many feedback requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const parsed = FeedbackRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: parsed.error.issues[0]?.message ?? "Invalid feedback payload.",
      param: parsed.error.issues[0]?.path.join(".") || null,
    });
  }

  if (!isFeedbackSourceEligible(parsed.data.source)) {
    throw new WorkerApiError({
      status: 400,
      code: "asr_feedback_unsupported",
      message:
        "Sign-Speak feedback applies only to Sign Language Recognition (SLR) segments, not ASR speech segments.",
      param: "source",
    });
  }

  const guardrail = evaluateSafetyGuardrail(
    [parsed.data.correction ?? "", parsed.data.comment ?? ""].filter(Boolean),
  );
  if (guardrail.blocked) {
    throw new WorkerApiError({
      status: 400,
      code: "prohibited_domain",
      message: guardrail.userMessage ?? "Content violates Sign-Speak Terms §3.5.",
      param: guardrail.categories.join(","),
    });
  }

  const apiBase = getApiBase(env);
  const res = await fetch(`${apiBase}/feedback`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      segment_id: parsed.data.segmentId,
      rating: parsed.data.rating,
      ...(parsed.data.correction ? { correction: parsed.data.correction } : {}),
      ...(parsed.data.comment ? { comment: parsed.data.comment } : {}),
    }),
  });

  if (!res.ok) {
    throw await mapUpstreamError(res);
  }

  return Response.json(
    {
      accepted: true,
      segmentId: parsed.data.segmentId,
    },
    { status: 201 },
  );
}

interface CachedUpstreamUsage {
  inputSecondsUsed: number;
  inputSecondsCap: number;
  creditsUsed: number;
  creditsBudget: number;
}

/**
 * GET /api/usage-summary — 5-minute SQLite cache, strictly s8k_sk_ only.
 * Never invokes GET /v1/usage with an s8k_pk_ publishable BYOK key (avoids 403 wrong_key_type).
 */
export async function handleUsageSummary(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const hasByokHeader = Boolean(request.headers.get(BYOK_HEADER_NAME)?.trim());
  const rpm = await guard.checkAndConsumeRpm(
    ipHash,
    hasByokHeader ? DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT : DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT,
  );
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many usage summary requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const summary = await guard.getUsageSummary({ ipHash });
  const demoWindow = {
    dailyCapCr: summary.demoWindow.dailyCapCr,
    dailyUsedCr: summary.demoWindow.dailyUsedCr,
    ipCapCr: summary.demoWindow.ipCapCr,
    ipUsedCr: summary.demoWindow.ipUsedCr,
    activeSessions: summary.demoWindow.activeSessions,
    maxSessions: summary.demoWindow.maxSessions,
    judgingReserveCr: summary.demoWindow.judgingReserveCr,
    totalUsedCr: summary.demoWindow.totalUsedCr,
  };

  const signSpeakKeyConfigured = Boolean(env.SIGN_SPEAK_API_KEY?.trim());

  // Inspect BYOK header BEFORE consulting shared SQLite usage_cache (zero BYOK cache bleed)
  const rawByok = request.headers.get(BYOK_HEADER_NAME)?.trim();
  const byokSecretKey =
    rawByok && BYOK_KEY_REGEX.test(rawByok) && rawByok.startsWith("s8k_sk_")
      ? rawByok
      : null;
  const serverSecretKey = env.SIGN_SPEAK_API_KEY?.trim().startsWith("s8k_sk_")
    ? env.SIGN_SPEAK_API_KEY.trim()
    : null;
  const isByokSecret = byokSecretKey !== null;
  const secretKeyForUsage = byokSecretKey ?? serverSecretKey;
  const responseHeaders: Record<string, string> = isByokSecret
    ? { "Cache-Control": "private, no-store" }
    : {};

  if (!isByokSecret && summary.usageCache?.fresh) {
    try {
      const cached = JSON.parse(summary.usageCache.payloadJson) as CachedUpstreamUsage;
      return Response.json(
        {
          demoWindow,
          accountRolling30d: {
            inputSecondsUsed: cached.inputSecondsUsed,
            inputSecondsCap: cached.inputSecondsCap,
            creditsUsed: cached.creditsUsed,
            creditsBudget: cached.creditsBudget,
            source: "upstream",
          },
          signSpeakKeyConfigured,
        },
        { headers: responseHeaders },
      );
    } catch {
      // Re-fetch if cache JSON was malformed
    }
  }

  if (secretKeyForUsage) {
    try {
      const apiBase = getApiBase(env);
      const startTimeSec = Math.floor(Date.now() / 1000) - 30 * 86_400;
      const res = await fetch(
        `${apiBase}/usage?start_time=${startTimeSec}&bucket=day&group_by=modality`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${secretKeyForUsage}`,
          },
        },
      );

      if (res.ok) {
        const payload = (await res.json()) as {
          quota?: {
            input_seconds?: {
              used_seconds?: number;
              limit_seconds?: number;
            };
            input_seconds_used?: number;
            input_seconds_limit?: number;
          };
          data?: Array<{ credits?: number; input_seconds?: number }>;
        };

        const rows = Array.isArray(payload.data) ? payload.data : [];
        const creditsUsed =
          Math.round(rows.reduce((sum, r) => sum + Number(r.credits ?? 0), 0) * 1000) / 1000;
        const summedSeconds =
          Math.round(rows.reduce((sum, r) => sum + Number(r.input_seconds ?? 0), 0) * 1000) / 1000;
        const inputSecondsUsed =
          typeof payload.quota?.input_seconds?.used_seconds === "number"
            ? payload.quota.input_seconds.used_seconds
            : typeof payload.quota?.input_seconds_used === "number"
              ? payload.quota.input_seconds_used
              : summedSeconds;
        const inputSecondsCap =
          typeof payload.quota?.input_seconds?.limit_seconds === "number"
            ? payload.quota.input_seconds.limit_seconds
            : typeof payload.quota?.input_seconds_limit === "number"
              ? payload.quota.input_seconds_limit
              : ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP;

        const normalized: CachedUpstreamUsage = {
          inputSecondsUsed,
          inputSecondsCap,
          creditsUsed,
          creditsBudget: ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS,
        };

        // Cache server-key usage in SQLite (never cache personal BYOK usage into shared cache)
        if (!isByokSecret && secretKeyForUsage === serverSecretKey) {
          await guard.setUsageCache(JSON.stringify(normalized));
        }

        return Response.json(
          {
            demoWindow,
            accountRolling30d: {
              ...normalized,
              source: "upstream",
            },
            signSpeakKeyConfigured,
          },
          { headers: responseHeaders },
        );
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "usage_summary_upstream_error",
          error: err instanceof Error ? err.message : "unknown_error",
        }),
      );
    }
  }

  return Response.json(
    {
      demoWindow,
      accountRolling30d: {
        inputSecondsUsed: summary.demoWindow.totalInputSecEst,
        inputSecondsCap: ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP,
        creditsUsed: summary.demoWindow.totalUsedCr,
        creditsBudget: ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS,
        source: "estimated",
      },
      signSpeakKeyConfigured,
    },
    { headers: responseHeaders },
  );
}
