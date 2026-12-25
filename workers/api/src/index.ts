import { BYOK_HEADER_NAME } from "@sightline/shared";
import { BudgetGuardDO } from "./budget-guard-do.js";
import type { AppEnv } from "./env.js";
import { handleCatalog } from "./routes/catalog.js";
import {
  handleRealtimeHangup,
  handleRealtimeRegister,
  handleRealtimeSession,
} from "./routes/realtime.js";
import { handleSpeech } from "./routes/speech.js";
import {
  handleCancelTranslation,
  handleCreateTranslation,
  handleFileUpload,
  handleGetTranslation,
  handleGetTranslationVtt,
} from "./routes/translations.js";
import {
  handleFeedback,
  handleTextTranslate,
  handleUsageSummary,
} from "./routes/utility.js";
import { WorkerApiError } from "./sign-speak-client.js";

export { BudgetGuardDO };

function resolveCorsOrigin(request: Request, env: AppEnv): string | null {
  const requestOrigin = new URL(request.url).origin;
  const reqOrigin = request.headers.get("Origin");
  if (reqOrigin && reqOrigin === requestOrigin) {
    return reqOrigin;
  }

  const configured = env.ALLOWED_ORIGINS?.trim() || "*";
  if (configured === "*") {
    return "*";
  }

  const allowedList = configured
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (reqOrigin && allowedList.includes(reqOrigin)) {
    return reqOrigin;
  }
  return null;
}

function withCorsHeaders(response: Response, request: Request, env: AppEnv): Response {
  const headers = new Headers(response.headers);
  const allowOrigin = resolveCorsOrigin(request, env);
  if (allowOrigin !== null) {
    headers.set("Access-Control-Allow-Origin", allowOrigin);
  }
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set(
    "Access-Control-Allow-Headers",
    `Content-Type, ${BYOK_HEADER_NAME}, Idempotency-Key`,
  );
  headers.set("Access-Control-Expose-Headers", "X-Estimated-Credits, X-Request-Id");
  headers.set("Access-Control-Max-Age", "600");
  headers.set("Vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function hashClientIp(request: Request, env: AppEnv): Promise<string> {
  const rawIp =
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "127.0.0.1";
  const salt = env.IP_HASH_SALT ?? "sightline-default-salt";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${rawIp}:${salt}`),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function errorResponse(err: unknown, path: string): Response {
  if (err instanceof WorkerApiError) {
    console.error(
      JSON.stringify({
        event: "api_error",
        path,
        status: err.status,
        code: err.code,
        requestId: err.requestId ?? null,
      }),
    );
    return Response.json(
      {
        error: {
          code: err.code,
          message: err.message,
          param: err.param ?? null,
          ...(err.allowByok !== undefined ? { allowByok: err.allowByok } : {}),
          ...(err.retryAfterSec != null ? { retryAfterSec: err.retryAfterSec } : {}),
          ...(err.requestId ? { requestId: err.requestId } : {}),
        },
      },
      {
        status: err.status,
        headers: err.retryAfterSec != null ? { "Retry-After": String(err.retryAfterSec) } : {},
      },
    );
  }

  console.error(
    JSON.stringify({
      event: "unhandled_api_error",
      path,
      error: err instanceof Error ? err.message : "unknown_error",
    }),
  );

  return Response.json(
    {
      error: {
        code: "internal_error",
        message: "An unexpected server error occurred.",
      },
    },
    { status: 500 },
  );
}

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return withCorsHeaders(new Response(null, { status: 204 }), request, env);
    }

    try {
      if (!path.startsWith("/api") && env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      if (request.method === "GET" && path === "/api/health") {
        return withCorsHeaders(
          Response.json({ ok: true, service: "sightline-api", timestamp: Date.now() }),
          request,
          env,
        );
      }

      const guard = env.BUDGET_GUARD.get(env.BUDGET_GUARD.idFromName("global"));
      const ipHash = await hashClientIp(request, env);

      if (request.method === "POST" && path === "/api/realtime/session") {
        return withCorsHeaders(
          await handleRealtimeSession(request, env, guard, ipHash),
          request,
          env,
        );
      }
      if (request.method === "POST" && path === "/api/realtime/register") {
        return withCorsHeaders(
          await handleRealtimeRegister(request, env, guard, ipHash),
          request,
          env,
        );
      }
      if (request.method === "POST" && path === "/api/realtime/hangup") {
        return withCorsHeaders(
          await handleRealtimeHangup(request, env, guard, ipHash),
          request,
          env,
        );
      }

      if (request.method === "POST" && path === "/api/files") {
        return withCorsHeaders(
          await handleFileUpload(request, env, guard, ipHash),
          request,
          env,
        );
      }

      if (request.method === "POST" && path === "/api/translations") {
        return withCorsHeaders(
          await handleCreateTranslation(request, env, guard, ipHash),
          request,
          env,
        );
      }

      const cancelMatch = /^\/api\/translations\/([^/]+)\/cancel$/.exec(path);
      if (request.method === "POST" && cancelMatch?.[1]) {
        return withCorsHeaders(
          await handleCancelTranslation(
            request,
            env,
            guard,
            ipHash,
            decodeURIComponent(cancelMatch[1]),
          ),
          request,
          env,
        );
      }

      const vttMatch = /^\/api\/translations\/([^/]+)\/vtt$/.exec(path);
      if (request.method === "GET" && vttMatch?.[1]) {
        return withCorsHeaders(
          await handleGetTranslationVtt(
            request,
            env,
            guard,
            ipHash,
            decodeURIComponent(vttMatch[1]),
          ),
          request,
          env,
        );
      }

      const getTxMatch = /^\/api\/translations\/([^/]+)$/.exec(path);
      if (request.method === "GET" && getTxMatch?.[1]) {
        return withCorsHeaders(
          await handleGetTranslation(
            request,
            env,
            guard,
            ipHash,
            decodeURIComponent(getTxMatch[1]),
          ),
          request,
          env,
        );
      }

      if (request.method === "POST" && path === "/api/speech") {
        return withCorsHeaders(await handleSpeech(request, env, guard, ipHash), request, env);
      }

      if (request.method === "POST" && path === "/api/text-translate") {
        return withCorsHeaders(
          await handleTextTranslate(request, env, guard, ipHash),
          request,
          env,
        );
      }

      if (request.method === "POST" && path === "/api/feedback") {
        return withCorsHeaders(await handleFeedback(request, env, guard, ipHash), request, env);
      }

      if (request.method === "GET" && path === "/api/usage-summary") {
        return withCorsHeaders(
          await handleUsageSummary(request, env, guard, ipHash),
          request,
          env,
        );
      }

      if (request.method === "GET" && path === "/api/catalog") {
        return withCorsHeaders(await handleCatalog(request, env, guard, ipHash), request, env);
      }

      throw new WorkerApiError({
        status: 404,
        code: "not_found",
        message: `Route ${request.method} ${path} not found.`,
      });
    } catch (err) {
      return withCorsHeaders(errorResponse(err, path), request, env);
    }
  },
} satisfies ExportedHandler<AppEnv>;
