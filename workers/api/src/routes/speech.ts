import {
  DEMO_BUDGET_POLICY,
  evaluateSafetyGuardrail,
  OFFICIAL_CREDIT_RATES_PER_MIN,
  SpeechRequestSchema,
} from "@sightline/shared";
import type { BudgetGuardDO } from "../budget-guard-do.js";
import type { AppEnv } from "../env.js";
import {
  parseJsonBody,
  resolveAuth,
  synthesizeSpeechWithBackoff,
  WorkerApiError,
} from "../sign-speak-client.js";

function estimateSpeechSeconds(textLength: number): number {
  // ~15 characters per second average spoken English cadence, minimum 1s
  return Math.max(1, textLength / 15);
}

export async function handleSpeech(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const body = await parseJsonBody(request);
  const parsed = SpeechRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: parsed.error.issues[0]?.message ?? "Invalid speech synthesis request.",
      param: parsed.error.issues[0]?.path.join(".") || null,
    });
  }

  const spokenText =
    "input" in parsed.data && typeof parsed.data.input === "string"
      ? parsed.data.input
      : (parsed.data.segments ?? []).map((s) => s.text).join(" ");

  const guardrail = evaluateSafetyGuardrail(spokenText);
  if (guardrail.blocked) {
    throw new WorkerApiError({
      status: 400,
      code: "prohibited_domain",
      message: guardrail.userMessage ?? "Content violates Sign-Speak Terms §3.5.",
      param: guardrail.categories.join(","),
    });
  }

  // Only spoken seconds are billed; silence between timed segments is $0.00
  const estimatedSeconds = estimateSpeechSeconds(spokenText.length);
  const estimatedCredits =
    Math.round(((estimatedSeconds / 60) * OFFICIAL_CREDIT_RATES_PER_MIN.tts) * 10000) / 10000;

  if (auth.mode === "byok") {
    const rpm = await guard.checkAndConsumeRpm(ipHash, DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT);
    if (!rpm.ok) {
      throw new WorkerApiError({
        status: 429,
        code: "rate_limited",
        message: "Rate limit exceeded.",
        retryAfterSec: rpm.retryAfterSec,
      });
    }
  } else {
    const resv = await guard.reserveRestBudget({
      ipHash,
      estimatedCredits,
      estimatedInputSeconds: estimatedSeconds,
    });
    if (!resv.ok) {
      throw new WorkerApiError({
        status: resv.reason === "rpm_limit_exceeded" ? 429 : 402,
        code:
          resv.reason === "rpm_limit_exceeded" ? "rate_limited" : "demo_budget_exhausted",
        message:
          "Shared demo budget limit reached for speech synthesis. Provide your own Sign-Speak key (BYOK) to continue.",
        allowByok: true,
      });
    }
  }

  try {
    const upstreamRes = await synthesizeSpeechWithBackoff(env, auth.apiKey, parsed.data);
    return new Response(upstreamRes.body, {
      status: 200,
      headers: {
        "Content-Type": upstreamRes.headers.get("Content-Type") ?? "audio/mpeg",
        "X-Estimated-Credits": estimatedCredits.toFixed(4),
      },
    });
  } catch (err) {
    if (auth.mode === "demo") {
      await guard.refundRestBudget({
        ipHash,
        credits: estimatedCredits,
        inputSeconds: estimatedSeconds,
      });
    }
    throw err;
  }
}
