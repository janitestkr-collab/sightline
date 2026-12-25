/**
 * Worker environment bindings extending Wrangler-generated `Env`
 * (`worker-configuration.d.ts`) with Wrangler secrets (`wrangler secret put`).
 */
export interface AppEnv extends Omit<Env, "ASSETS" | "ALLOWED_ORIGINS"> {
  /** Server-only secret key (`s8k_sk_...`) provisioned via `wrangler secret put`. */
  SIGN_SPEAK_API_KEY?: string;
  /** Secret salt for SHA-256 IP hashing provisioned via `wrangler secret put`. */
  IP_HASH_SALT?: string;
  /** Comma-separated allowed cross-origin list or `*` (same-origin is always supported). */
  ALLOWED_ORIGINS?: string;
  /** Static asset binding when serving SPA + API from a single Worker origin. */
  ASSETS?: {
    fetch(request: Request): Promise<Response>;
  };
}

declare global {
  namespace Cloudflare {
    interface Env {
      SIGN_SPEAK_API_KEY?: string;
      IP_HASH_SALT?: string;
    }
  }
}
