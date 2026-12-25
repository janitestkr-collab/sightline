import {
  SIGN_SPEAK_AVATARS,
  SIGN_SPEAK_MODELS,
  type CatalogResponse,
} from "@sightline/shared";
import type { AppEnv } from "../env.js";
import { getApiBase, resolveAuth } from "../sign-speak-client.js";

function fallbackCatalog(): CatalogResponse {
  return {
    models: [
      { id: SIGN_SPEAK_MODELS.SLR_GLIMPSE, modality: "slr", status: "active", realtime: true },
      { id: SIGN_SPEAK_MODELS.SLR_GLANCE, modality: "slr", status: "active", realtime: true },
      { id: SIGN_SPEAK_MODELS.SLR_VIEW, modality: "slr", status: "active", realtime: true },
      { id: SIGN_SPEAK_MODELS.SLR_GAZE, modality: "slr", status: "active", realtime: true },
      { id: SIGN_SPEAK_MODELS.SLG_DEFAULT, modality: "slg", status: "active", realtime: true },
      { id: SIGN_SPEAK_MODELS.ASR_DEFAULT, modality: "asr", status: "active", realtime: true },
    ],
    avatars: SIGN_SPEAK_AVATARS.map((id, idx) => ({
      id,
      name: idx === 0 ? "Theo (v2-subject-1)" : idx === 1 ? "Default Female (v2-subject-2)" : "Avatar 3 (v2-subject-3)",
      previewUrl: null,
      custom: false,
    })),
    languages: [
      { code: "ase", kind: "sign", name: "American Sign Language" },
      { code: "en", kind: "spoken", name: "English" },
    ],
    fetchedAt: Date.now(),
    source: "fallback",
  };
}

export async function handleCatalog(request: Request, env: AppEnv): Promise<Response> {
  let apiKey: string | null = null;
  try {
    apiKey = resolveAuth(request, env).apiKey;
  } catch {
    return Response.json(fallbackCatalog(), {
      headers: { "Cache-Control": "public, max-age=300" },
    });
  }

  const apiBase = getApiBase(env);
  const headers = { Authorization: `Bearer ${apiKey}` };

  try {
    const [modelsRes, avatarsRes, languagesRes] = await Promise.all([
      fetch(`${apiBase}/models`, { headers }),
      fetch(`${apiBase}/avatars`, { headers }),
      fetch(`${apiBase}/languages`, { headers }),
    ]);

    if (!modelsRes.ok || !avatarsRes.ok || !languagesRes.ok) {
      return Response.json(fallbackCatalog(), {
        headers: { "Cache-Control": "public, max-age=60" },
      });
    }

    const [modelsJson, avatarsJson, languagesJson] = (await Promise.all([
      modelsRes.json(),
      avatarsRes.json(),
      languagesRes.json(),
    ])) as [
      { data?: Array<{ id: string; modality?: string; status?: string; realtime?: boolean }> },
      { data?: Array<{ id: string; name?: string; preview_url?: string | null; custom?: boolean }> },
      { data?: Array<{ code?: string; id?: string; kind?: string; name?: string }> },
    ];

    const payload: CatalogResponse = {
      models: (modelsJson.data ?? []).map((m) => ({
        id: m.id,
        modality: m.modality ?? "unknown",
        status: m.status,
        realtime: m.realtime,
      })),
      avatars: (avatarsJson.data ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        previewUrl: a.preview_url ?? null,
        custom: a.custom,
      })),
      languages: (languagesJson.data ?? []).map((l) => ({
        code: l.code ?? l.id ?? "en",
        kind: l.kind,
        name: l.name,
      })),
      fetchedAt: Date.now(),
      source: "upstream",
    };

    return Response.json(payload, {
      headers: { "Cache-Control": "public, max-age=300" },
    });
  } catch {
    return Response.json(fallbackCatalog(), {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  }
}
