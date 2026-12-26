import {
  CreateTranslationRequestSchema,
  DEMO_BUDGET_POLICY,
  evaluateSafetyGuardrail,
  OFFICIAL_CREDIT_RATES_PER_MIN,
  OPAQUE_RESOURCE_ID_REGEX,
  SIGN_SPEAK_MODELS,
  type TranslationSegment,
} from "@sightline/shared";
import type { BudgetGuardDO } from "../budget-guard-do.js";
import type { AppEnv } from "../env.js";
import {
  deleteUpstreamFile,
  fetchUpstreamFileMeta,
  getApiBase,
  mapUpstreamError,
  parseJsonBody,
  resolveAuth,
  uploadFileAndWaitReady,
  WorkerApiError,
} from "../sign-speak-client.js";

function formatVttTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const mins = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function sanitizeDispositionStem(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "").slice(0, 128);
  return cleaned || "translation";
}

function assertValidTranslationId(translationId: string): void {
  if (!OPAQUE_RESOURCE_ID_REGEX.test(translationId)) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: "Invalid translationId format.",
      param: "translationId",
    });
  }
}

function buildWebVtt(segments: TranslationSegment[]): string {
  const blocks = segments.map(
    (seg) => `${formatVttTimestamp(seg.start)} --> ${formatVttTimestamp(seg.end)}\n${seg.text}`,
  );
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
}

export async function handleFileUpload(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const rpm = await guard.checkAndConsumeRpm(ipHash, DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT);
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many file upload requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_content_type",
      message: "File uploads must use multipart/form-data.",
    });
  }

  const contentLengthRaw = request.headers.get("Content-Length");
  if (contentLengthRaw !== null) {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > DEMO_BUDGET_POLICY.DEMO_MAX_UPLOAD_BYTES) {
      throw new WorkerApiError({
        status: 413,
        code: "payload_too_large",
        message:
          auth.mode === "demo"
            ? "Demo uploads are limited to 25 MB. Add your own Sign-Speak key (BYOK) or compress your clip."
            : "Upload payload exceeds the 25 MB Worker request limit.",
        ...(auth.mode === "demo" ? { allowByok: true } : {}),
      });
    }
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_multipart",
      message: "Unable to parse multipart upload body.",
    });
  }

  const fileEntry = formData.get("file");
  if (!fileEntry || typeof fileEntry === "string") {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: "Missing binary `file` field in multipart upload.",
      param: "file",
    });
  }

  const blob = fileEntry as File;
  if (blob.size > DEMO_BUDGET_POLICY.DEMO_MAX_UPLOAD_BYTES) {
    throw new WorkerApiError({
      status: 413,
      code: "payload_too_large",
      message:
        auth.mode === "demo"
          ? "Demo uploads are limited to 25 MB. Add your own Sign-Speak key (BYOK) or compress your clip."
          : "Upload payload exceeds the 25 MB Worker request limit.",
      ...(auth.mode === "demo" ? { allowByok: true } : {}),
    });
  }

  const uploaded = await uploadFileAndWaitReady(
    env,
    auth.apiKey,
    blob,
    blob.name || "sightline-clip.mp4",
  );

  if (
    auth.mode === "demo" &&
    (uploaded.durationSec === null ||
      !Number.isFinite(uploaded.durationSec) ||
      uploaded.durationSec <= 0 ||
      uploaded.durationSec > DEMO_BUDGET_POLICY.DEMO_MAX_MEDIA_DURATION_SEC)
  ) {
    await deleteUpstreamFile(env, auth.apiKey, uploaded.fileId);
    throw new WorkerApiError({
      status: 413,
      code: "demo_duration_exceeded",
      message:
        uploaded.durationSec === null || !Number.isFinite(uploaded.durationSec) || uploaded.durationSec <= 0
          ? "Demo uploads require verifiable media duration <= 60 seconds. Provide a standard MP4/WebM clip or supply your own Sign-Speak key (BYOK)."
          : "Demo uploads are capped at 60 seconds to preserve shared judging credits. Trim your clip or supply your own Sign-Speak key (BYOK).",
      allowByok: true,
    });
  }

  if (auth.mode === "demo" && uploaded.durationSec !== null) {
    await guard.recordUploadedFile({
      fileId: uploaded.fileId,
      ipHash,
      durationSec: uploaded.durationSec,
    });
  }

  return Response.json(uploaded);
}

export async function handleCreateTranslation(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
): Promise<Response> {
  const auth = resolveAuth(request, env);
  const body = await parseJsonBody(request);
  const parsed = CreateTranslationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerApiError({
      status: 400,
      code: "invalid_parameter",
      message: parsed.error.issues[0]?.message ?? "Invalid translation request.",
      param: parsed.error.issues[0]?.path.join(".") || null,
    });
  }

  if (parsed.data.hint) {
    const guardrail = evaluateSafetyGuardrail(parsed.data.hint);
    if (guardrail.blocked) {
      throw new WorkerApiError({
        status: 400,
        code: "prohibited_domain",
        message: guardrail.userMessage ?? "Content violates Sign-Speak Terms §3.5.",
        param: guardrail.categories.join(","),
      });
    }
  }

  let estimatedDurationSec = parsed.data.durationSec ?? 20;
  let estimatedCredits =
    (estimatedDurationSec / 60) * OFFICIAL_CREDIT_RATES_PER_MIN.slr.batch["iris.5.gaze"];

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
    const rpm = await guard.checkAndConsumeRpm(ipHash, DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT);
    if (!rpm.ok) {
      throw new WorkerApiError({
        status: 429,
        code: "rate_limited",
        message: "Too many translation requests. Please wait a moment.",
        retryAfterSec: rpm.retryAfterSec,
      });
    }

    // P1-1 / SEC-P1-1: Never trust client-supplied durationSec in demo mode.
    // Resolve duration strictly from BudgetGuardDO (file_id + ip_hash) or server-side GET /v1/files/{fileId}.
    const lookup = await guard.lookupUploadedFile({
      fileId: parsed.data.fileId,
      ipHash,
    });

    if (lookup.status === "wrong_owner") {
      throw new WorkerApiError({
        status: 403,
        code: "file_not_owned",
        message: "This uploaded file does not belong to your demo session.",
        allowByok: true,
      });
    }

    let verifiedDurationSec: number;
    if (lookup.status === "found") {
      verifiedDurationSec = lookup.durationSec;
    } else {
      const upstreamFile = await fetchUpstreamFileMeta(env, auth.apiKey, parsed.data.fileId);
      if (upstreamFile.status !== "ready") {
        throw new WorkerApiError({
          status: 403,
          code: "file_not_ready",
          message: `Uploaded file is currently ${upstreamFile.status} and not ready for demo translation.`,
          allowByok: true,
        });
      }
      if (
        upstreamFile.durationSec === null ||
        !Number.isFinite(upstreamFile.durationSec) ||
        upstreamFile.durationSec <= 0 ||
        upstreamFile.durationSec > DEMO_BUDGET_POLICY.DEMO_MAX_MEDIA_DURATION_SEC
      ) {
        throw new WorkerApiError({
          status: 413,
          code: "demo_duration_exceeded",
          message:
            "Demo translations require server-verified ready media <= 60 seconds. Provide your own Sign-Speak key (BYOK) for longer clips.",
          allowByok: true,
        });
      }
      verifiedDurationSec = upstreamFile.durationSec;
    }

    if (
      !Number.isFinite(verifiedDurationSec) ||
      verifiedDurationSec <= 0 ||
      verifiedDurationSec > DEMO_BUDGET_POLICY.DEMO_MAX_MEDIA_DURATION_SEC
    ) {
      throw new WorkerApiError({
        status: 413,
        code: "demo_duration_exceeded",
        message:
          "Demo translations require server-verified media duration <= 60 seconds. Provide your own Sign-Speak key (BYOK) for longer clips.",
        allowByok: true,
      });
    }

    estimatedDurationSec = verifiedDurationSec;
    estimatedCredits =
      (verifiedDurationSec / 60) * OFFICIAL_CREDIT_RATES_PER_MIN.slr.batch["iris.5.gaze"];

    const resv = await guard.reserveRestBudget({
      ipHash,
      estimatedCredits,
      estimatedInputSeconds: verifiedDurationSec,
      skipRpm: true,
    });
    if (!resv.ok) {
      throw new WorkerApiError({
        status: resv.reason === "rpm_limit_exceeded" ? 429 : 402,
        code:
          resv.reason === "rpm_limit_exceeded" ? "rate_limited" : "demo_budget_exhausted",
        message:
          "Shared demo budget limit reached for batch Gaze refinement. Provide your own Sign-Speak key (BYOK) to continue.",
        allowByok: true,
      });
    }
  }

  const idemKey =
    parsed.data.idempotencyKey ?? request.headers.get("Idempotency-Key") ?? crypto.randomUUID();
  const apiBase = getApiBase(env);

  try {
    const upstreamRes = await fetch(`${apiBase}/sign/translations`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify({
        model: SIGN_SPEAK_MODELS.SLR_GAZE,
        input: { file_id: parsed.data.fileId },
        ...(parsed.data.hint?.trim() ? { hint: parsed.data.hint.trim() } : {}),
        response_format: parsed.data.responseFormat,
      }),
    });

    if (!upstreamRes.ok) {
      throw await mapUpstreamError(upstreamRes);
    }

    const upstream = (await upstreamRes.json()) as {
      id: string;
      status: string;
      model?: string;
    };

    return Response.json(
      {
        id: upstream.id,
        status: upstream.status,
        model: upstream.model ?? SIGN_SPEAK_MODELS.SLR_GAZE,
      },
      { status: 202 },
    );
  } catch (err) {
    if (auth.mode === "demo") {
      await guard.refundRestBudget({
        ipHash,
        credits: estimatedCredits,
        inputSeconds: estimatedDurationSec,
      });
    }
    throw err;
  }
}

interface UpstreamTranslationRecord {
  id: string;
  status: string;
  text?: string | null;
  confidence?: number | null;
  segments?: Array<{ id: string; start: number; end: number; text: string }>;
  caption_file?: { url?: string | null } | null;
  usage?: { input_seconds?: number } | null;
  error?: { code?: string; message?: string } | null;
}

async function fetchUpstreamTranslation(
  env: AppEnv,
  apiKey: string,
  translationId: string,
): Promise<UpstreamTranslationRecord> {
  const apiBase = getApiBase(env);
  const res = await fetch(
    `${apiBase}/sign/translations/${encodeURIComponent(translationId)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    },
  );
  if (!res.ok) {
    throw await mapUpstreamError(res);
  }
  return (await res.json()) as UpstreamTranslationRecord;
}

export async function handleGetTranslation(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
  translationId: string,
): Promise<Response> {
  assertValidTranslationId(translationId);
  const auth = resolveAuth(request, env);
  const rpm = await guard.checkAndConsumeRpm(
    ipHash,
    auth.mode === "byok" ? DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT : DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT,
  );
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many translation status requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const upstream = await fetchUpstreamTranslation(env, auth.apiKey, translationId);

  if (upstream.status === "failed") {
    console.error(
      JSON.stringify({
        event: "translation_job_failed",
        translationId,
        code: upstream.error?.code ?? "unknown",
      }),
    );
  }

  return Response.json({
    id: upstream.id,
    status: upstream.status,
    text: upstream.text ?? null,
    confidence: typeof upstream.confidence === "number" ? upstream.confidence : null,
    segments: Array.isArray(upstream.segments) ? upstream.segments : [],
    captionFileUrl: upstream.caption_file?.url ?? null,
    usage:
      typeof upstream.usage?.input_seconds === "number"
        ? { inputSeconds: upstream.usage.input_seconds }
        : null,
    error: upstream.error
      ? {
          code: upstream.error.code ?? "processing_failed",
          message: upstream.error.message ?? "Translation failed.",
        }
      : null,
  });
}

export async function handleGetTranslationVtt(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
  translationId: string,
): Promise<Response> {
  assertValidTranslationId(translationId);
  const auth = resolveAuth(request, env);
  const rpm = await guard.checkAndConsumeRpm(
    ipHash,
    auth.mode === "byok" ? DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT : DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT,
  );
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many VTT export requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const upstream = await fetchUpstreamTranslation(env, auth.apiKey, translationId);

  if (upstream.status !== "completed") {
    throw new WorkerApiError({
      status: 409,
      code: "translation_not_ready",
      message: `Translation is currently ${upstream.status}.`,
    });
  }

  const safeFileStem = sanitizeDispositionStem(translationId);

  if (upstream.caption_file?.url) {
    let captionUrl: URL;
    try {
      captionUrl = new URL(upstream.caption_file.url);
    } catch {
      throw new WorkerApiError({
        status: 502,
        code: "invalid_upstream_response",
        message: "Upstream caption URL is malformed.",
      });
    }
    if (captionUrl.protocol !== "https:") {
      throw new WorkerApiError({
        status: 502,
        code: "invalid_upstream_response",
        message: "Upstream caption URL must use HTTPS.",
      });
    }

    let vttRes: Response;
    try {
      vttRes = await fetch(captionUrl.toString(), { redirect: "error" });
    } catch {
      throw new WorkerApiError({
        status: 502,
        code: "invalid_upstream_response",
        message: "Upstream caption download failed or attempted an unsafe redirect.",
      });
    }
    if (!vttRes.ok) {
      throw await mapUpstreamError(vttRes);
    }
    return new Response(vttRes.body, {
      status: 200,
      headers: {
        "Content-Type": "text/vtt; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeFileStem}.vtt"`,
      },
    });
  }

  const segments = Array.isArray(upstream.segments) ? upstream.segments : [];
  const vtt = buildWebVtt(segments);
  return new Response(vtt, {
    status: 200,
    headers: {
      "Content-Type": "text/vtt; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeFileStem}.vtt"`,
    },
  });
}

export async function handleCancelTranslation(
  request: Request,
  env: AppEnv,
  guard: DurableObjectStub<BudgetGuardDO>,
  ipHash: string,
  translationId: string,
): Promise<Response> {
  assertValidTranslationId(translationId);
  const auth = resolveAuth(request, env);
  const rpm = await guard.checkAndConsumeRpm(
    ipHash,
    auth.mode === "byok" ? DEMO_BUDGET_POLICY.BYOK_RPM_LIMIT : DEMO_BUDGET_POLICY.DEMO_RPM_LIMIT,
  );
  if (!rpm.ok) {
    throw new WorkerApiError({
      status: 429,
      code: "rate_limited",
      message: "Too many cancel requests. Please wait a moment.",
      retryAfterSec: rpm.retryAfterSec,
    });
  }

  const apiBase = getApiBase(env);
  const res = await fetch(
    `${apiBase}/sign/translations/${encodeURIComponent(translationId)}/cancel`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.apiKey}`,
      },
    },
  );

  if (!res.ok) {
    throw await mapUpstreamError(res);
  }

  const body = (await res.json()) as { id?: string; status?: string };
  return Response.json({
    id: body.id ?? translationId,
    status: body.status ?? "canceled",
  });
}
