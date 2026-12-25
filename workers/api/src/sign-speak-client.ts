import {
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  DEMO_BUDGET_POLICY,
  SIGN_SPEAK_API_BASE,
  SIGN_SPEAK_BETA_HEADERS,
  SIGN_SPEAK_MODELS,
  type LockedRealtimeConfig,
  type RealtimeSessionRequest,
  type SpeechRequest,
} from "@sightline/shared";
import type { AppEnv } from "./env.js";

export interface ResolvedAuth {
  apiKey: string;
  mode: "demo" | "byok";
  isSecretKey: boolean;
}

export class WorkerApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly param?: string | null;
  readonly allowByok?: boolean;
  readonly retryAfterSec?: number | null;
  readonly requestId?: string | null;

  constructor(opts: {
    status: number;
    code: string;
    message: string;
    param?: string | null;
    allowByok?: boolean;
    retryAfterSec?: number | null;
    requestId?: string | null;
  }) {
    super(opts.message);
    this.name = "WorkerApiError";
    this.status = opts.status;
    this.code = opts.code;
    this.param = opts.param ?? null;
    this.allowByok = opts.allowByok;
    this.retryAfterSec = opts.retryAfterSec ?? null;
    this.requestId = opts.requestId ?? null;
  }
}

export function resolveAuth(request: Request, env: AppEnv): ResolvedAuth {
  const rawByok = request.headers.get(BYOK_HEADER_NAME)?.trim();
  if (rawByok) {
    if (!BYOK_KEY_REGEX.test(rawByok)) {
      throw new WorkerApiError({
        status: 400,
        code: "invalid_byok_key",
        message: "Provided Sign-Speak key must match an s8k_sk_ or s8k_pk_ key format.",
        param: BYOK_HEADER_NAME,
      });
    }
    return {
      apiKey: rawByok,
      mode: "byok",
      isSecretKey: rawByok.startsWith("s8k_sk_"),
    };
  }

  const serverKey = env.SIGN_SPEAK_API_KEY?.trim();
  if (!serverKey) {
    throw new WorkerApiError({
      status: 503,
      code: "server_not_configured",
      message: "Demo API key is not configured on this Worker. Provide your own key via BYOK.",
      allowByok: true,
    });
  }

  return {
    apiKey: serverKey,
    mode: "demo",
    isSecretKey: serverKey.startsWith("s8k_sk_"),
  };
}

export function getApiBase(env: AppEnv): string {
  return (env.SIGN_SPEAK_API_BASE ?? SIGN_SPEAK_API_BASE).replace(/\/+$/, "");
}

/**
 * Enforces Content-Type: application/json on JSON POST endpoints so cross-origin
 * simple-CORS (text/plain) requests cannot bypass preflight checks.
 */
export async function parseJsonBody(request: Request): Promise<unknown> {
  const contentType = (request.headers.get("Content-Type") ?? "").toLowerCase();
  if (!contentType.includes("application/json")) {
    throw new WorkerApiError({
      status: 415,
      code: "invalid_content_type",
      message: "JSON endpoints require Content-Type: application/json.",
    });
  }
  return request.json().catch(() => null);
}

/**
 * Strictly constructs multipart/form-data with `purpose` appended BEFORE `file`.
 * Sign-Speak rejects uploads where `file` precedes `purpose` with HTTP 400.
 */
export function buildPurposeFirstMultipart(file: Blob, filename: string): FormData {
  const safeName = filename.replace(/[^\w.\-() ]+/g, "_").slice(0, 128) || "upload.mp4";
  const form = new FormData();
  form.append("purpose", "input");
  form.append("file", file, safeName);
  return form;
}

export interface UpstreamErrorPayload {
  error?: {
    type?: string;
    code?: string;
    message?: string;
    param?: string | null;
  };
  request_id?: string | null;
}

export async function mapUpstreamError(res: Response): Promise<WorkerApiError> {
  const requestId = res.headers.get("request-id");
  const retryAfterRaw = res.headers.get("Retry-After");
  const retryAfterSec =
    retryAfterRaw !== null && Number.isFinite(Number(retryAfterRaw))
      ? Number(retryAfterRaw)
      : null;

  let payload: UpstreamErrorPayload = {};
  try {
    const contentType = res.headers.get("Content-Type") ?? "";
    if (contentType.includes("application/json")) {
      payload = (await res.json()) as UpstreamErrorPayload;
    }
  } catch {
    // Keep empty payload on non-JSON upstream responses
  }

  const upstreamCode = payload.error?.code ?? "upstream_error";
  const upstreamMsg = payload.error?.message ?? `Sign-Speak API returned HTTP ${res.status}.`;
  const upstreamReqId = payload.request_id ?? requestId ?? null;

  if (
    res.status === 402 ||
    upstreamCode === "insufficient_credits" ||
    upstreamCode === "account_suspended" ||
    (res.status === 429 && upstreamCode === "quota_exceeded")
  ) {
    return new WorkerApiError({
      status: res.status,
      code: "upstream_quota_exceeded",
      message: upstreamMsg,
      param: payload.error?.param ?? null,
      allowByok: true,
      retryAfterSec,
      requestId: upstreamReqId,
    });
  }

  return new WorkerApiError({
    status: res.status >= 400 ? res.status : 502,
    code: upstreamCode,
    message: upstreamMsg,
    param: payload.error?.param ?? null,
    allowByok: res.status === 401 || res.status === 403,
    retryAfterSec,
    requestId: upstreamReqId,
  });
}

export function buildLockedSessionConfig(
  req: RealtimeSessionRequest,
  options: { allowBeta: boolean },
): { session: LockedRealtimeConfig; betaHeader: string | null } {
  const modalities = Array.from(new Set(req.modalities));
  const session: LockedRealtimeConfig = { modalities };
  const betaTokens: string[] = [];

  if (modalities.includes("slr")) {
    const slrConfig: NonNullable<LockedRealtimeConfig["slr"]> = {
      model: SIGN_SPEAK_MODELS.SLR_GLANCE,
      fps: 30,
      interim: {
        model: SIGN_SPEAK_MODELS.SLR_GLIMPSE,
        rate_hz: 3,
      },
    };
    if (options.allowBeta) {
      slrConfig.continuous = true;
      slrConfig.eagerness = req.eagerness;
      betaTokens.push(SIGN_SPEAK_BETA_HEADERS.SLR_CONTINUOUS);
      if (req.sadEnabled) {
        slrConfig.sign_activity_detection = {
          enabled: true,
          autotrigger: true,
        };
        betaTokens.push(SIGN_SPEAK_BETA_HEADERS.SIGN_ACTIVITY_DETECTION);
      }
    }
    session.slr = slrConfig;
  }

  if (modalities.includes("slg")) {
    // Strictly omit size, width, and height so slg.3 streams native 512px height without upscaling blur
    session.slg = {
      model: SIGN_SPEAK_MODELS.SLG_DEFAULT,
      avatar: req.avatar,
      quality: "fast",
      fps: 20,
      discourse_management: true,
      background: req.slgBackground,
      ...(req.slgBackground === "solid"
        ? { background_color: req.slgBackgroundColor ?? DEMO_BUDGET_POLICY.SLG_SOLID_BACKDROP_HEX }
        : {}),
    };
  }

  if (modalities.includes("asr")) {
    session.asr = {
      model: SIGN_SPEAK_MODELS.ASR_DEFAULT,
      ...(req.asrHint?.trim()
        ? { hint: req.asrHint.trim().slice(0, DEMO_BUDGET_POLICY.ASR_HINT_MAX_CHARS) }
        : {}),
    };
  }

  return {
    session,
    betaHeader: betaTokens.length > 0 ? betaTokens.join(", ") : null,
  };
}

export interface MintClientSecretResult {
  clientSecret: string;
  expiresAt: number;
  iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>;
  lockedConfig: LockedRealtimeConfig;
  betaMode: { continuous: boolean; sad: boolean };
}

export async function mintRealtimeClientSecret(
  env: AppEnv,
  apiKey: string,
  req: RealtimeSessionRequest,
): Promise<MintClientSecretResult> {
  const apiBase = getApiBase(env);

  const attemptMint = async (allowBeta: boolean) => {
    const { session, betaHeader } = buildLockedSessionConfig(req, { allowBeta });
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };
    if (betaHeader) {
      headers["Sign-Speak-Beta"] = betaHeader;
    }

    const res = await fetch(`${apiBase}/realtime/client_secrets`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        expires_after_seconds: 60,
        session,
      }),
    });

    return { res, session };
  };

  let attempt = await attemptMint(true);
  let usedBeta = true;

  if (attempt.res.status === 403) {
    const cloned = attempt.res.clone();
    const mapped = await mapUpstreamError(cloned);
    if (mapped.code === "beta_required") {
      console.log(
        JSON.stringify({
          event: "realtime_beta_degraded",
          requestId: mapped.requestId,
        }),
      );
      attempt = await attemptMint(false);
      usedBeta = false;
    }
  }

  if (!attempt.res.ok) {
    throw await mapUpstreamError(attempt.res);
  }

  const body = (await attempt.res.json()) as {
    client_secret?: { value?: string; expires_at?: number };
    ice_servers?: Array<{ urls: string | string[]; username?: string; credential?: string }>;
  };

  if (!body.client_secret?.value || !body.client_secret?.expires_at) {
    throw new WorkerApiError({
      status: 502,
      code: "invalid_upstream_response",
      message: "Sign-Speak returned an incomplete realtime client secret.",
    });
  }

  return {
    clientSecret: body.client_secret.value,
    expiresAt: body.client_secret.expires_at,
    iceServers: Array.isArray(body.ice_servers) ? body.ice_servers : [],
    lockedConfig: attempt.session,
    betaMode: {
      continuous: usedBeta && Boolean(attempt.session.slr?.continuous),
      sad: usedBeta && Boolean(attempt.session.slr?.sign_activity_detection?.enabled),
    },
  };
}

export async function hangupRealtimeCall(
  env: AppEnv,
  apiKey: string,
  callId: string,
): Promise<{ upstreamStatus: number }> {
  const apiBase = getApiBase(env);
  const res = await fetch(`${apiBase}/realtime/calls/${encodeURIComponent(callId)}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  // 200, 204, and 404 (already ended by browser) are all idempotent success states
  if (res.ok || res.status === 404) {
    return { upstreamStatus: res.status };
  }

  throw await mapUpstreamError(res);
}

export interface UploadedFileReady {
  fileId: string;
  status: "ready";
  durationSec: number | null;
  mimeType: string | null;
}

export interface UpstreamFileMeta {
  fileId: string;
  status: string;
  durationSec: number | null;
  mimeType: string | null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function fetchUpstreamFileMeta(
  env: AppEnv,
  apiKey: string,
  fileId: string,
): Promise<UpstreamFileMeta> {
  const apiBase = getApiBase(env);
  const res = await fetch(`${apiBase}/files/${encodeURIComponent(fileId)}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });
  if (!res.ok) {
    throw await mapUpstreamError(res);
  }
  const meta = (await res.json()) as {
    id?: string;
    status?: string;
    duration_sec?: number | null;
    mime_type?: string | null;
  };
  return {
    fileId: meta.id ?? fileId,
    status: typeof meta.status === "string" ? meta.status : "unknown",
    durationSec:
      typeof meta.duration_sec === "number" && Number.isFinite(meta.duration_sec)
        ? meta.duration_sec
        : null,
    mimeType: typeof meta.mime_type === "string" ? meta.mime_type : null,
  };
}

export async function deleteUpstreamFile(
  env: AppEnv,
  apiKey: string,
  fileId: string,
): Promise<void> {
  const apiBase = getApiBase(env);
  await fetch(`${apiBase}/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  }).catch(() => {});
}

export async function uploadFileAndWaitReady(
  env: AppEnv,
  apiKey: string,
  file: Blob,
  filename: string,
  options?: { pollIntervalMs?: number; maxWaitMs?: number },
): Promise<UploadedFileReady> {
  const apiBase = getApiBase(env);
  const form = buildPurposeFirstMultipart(file, filename);

  const uploadRes = await fetch(`${apiBase}/files`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!uploadRes.ok) {
    throw await mapUpstreamError(uploadRes);
  }

  let meta = (await uploadRes.json()) as {
    id?: string;
    status?: string;
    duration_sec?: number | null;
    mime_type?: string | null;
    error?: { code?: string; message?: string } | null;
  };

  if (!meta.id) {
    throw new WorkerApiError({
      status: 502,
      code: "invalid_upstream_response",
      message: "Sign-Speak file upload response omitted file id.",
    });
  }

  const fileId = meta.id;
  const pollIntervalMs = options?.pollIntervalMs ?? 150;
  const maxWaitMs = options?.maxWaitMs ?? 15_000;
  const deadline = Date.now() + maxWaitMs;

  while (meta.status !== "ready") {
    if (meta.status === "rejected" || meta.status === "failed") {
      throw new WorkerApiError({
        status: 422,
        code: meta.error?.code ?? "unsupported_media",
        message: meta.error?.message ?? "Uploaded media file was rejected by Sign-Speak.",
      });
    }
    if (Date.now() >= deadline) {
      throw new WorkerApiError({
        status: 504,
        code: "file_processing_timeout",
        message: "Uploaded file is still processing. Please retry shortly.",
      });
    }

    await sleep(pollIntervalMs);
    const pollRes = await fetch(`${apiBase}/files/${encodeURIComponent(fileId)}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    if (!pollRes.ok) {
      throw await mapUpstreamError(pollRes);
    }
    meta = (await pollRes.json()) as typeof meta;
  }

  return {
    fileId,
    status: "ready",
    durationSec: typeof meta.duration_sec === "number" ? meta.duration_sec : null,
    mimeType: typeof meta.mime_type === "string" ? meta.mime_type : null,
  };
}

export async function synthesizeSpeechWithBackoff(
  env: AppEnv,
  apiKey: string,
  payload: SpeechRequest,
): Promise<Response> {
  const apiBase = getApiBase(env);
  const backoffScheduleMs = [600, 1500];

  const upstreamBody: Record<string, unknown> = {
    voice: payload.voice,
    language: payload.language,
  };
  if ("input" in payload && typeof payload.input === "string") {
    upstreamBody.input = payload.input;
  } else if ("segments" in payload && Array.isArray(payload.segments)) {
    upstreamBody.segments = payload.segments;
  }

  for (let attempt = 0; attempt <= backoffScheduleMs.length; attempt += 1) {
    const res = await fetch(`${apiBase}/audio/speech`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(upstreamBody),
    });

    if (res.ok) {
      return res;
    }

    if (res.status === 503 && attempt < backoffScheduleMs.length) {
      const retryHeader = res.headers.get("Retry-After");
      const parsedRetryMs =
        retryHeader !== null && Number.isFinite(Number(retryHeader))
          ? Math.max(0, Number(retryHeader) * 1000)
          : null;
      const delayMs =
        parsedRetryMs !== null
          ? Math.min(parsedRetryMs, backoffScheduleMs[attempt]!)
          : backoffScheduleMs[attempt]!;
      if (delayMs > 0) {
        await sleep(delayMs);
      }
      continue;
    }

    throw await mapUpstreamError(res);
  }

  throw new WorkerApiError({
    status: 503,
    code: "overloaded",
    message: "Speech synthesis is temporarily overloaded. Please retry.",
  });
}
