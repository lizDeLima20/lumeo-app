/**
 * Lumeo's own server (Supabase Edge Functions: premium, rewards, account, community) from a
 * browser, as LumeoServer.java does it on Android: POST {base}{path} with JSON and the account's
 * Firebase ID token. The address is public and carries no key; the functions check the token.
 *
 * Errors are rejected as `LumeoServerError` with the same status names the native side gives
 * ("UNAUTHENTICATED", "NOT_FOUND", "UNAVAILABLE"...), so every screen keeps its messages.
 */
export class LumeoServerError extends Error {
  public constructor(public readonly code: string, message: string) { super(message); this.name = "LumeoServerError"; }
}

/** The server's address: the build's VITE_LUMEO_SERVER_URL, else the one the Android build uses. */
export const DEFAULT_LUMEO_SERVER = "https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1";

const STATUS_BY_HTTP: Readonly<Record<number, string>> = {
  400: "INVALID_ARGUMENT", 401: "UNAUTHENTICATED", 403: "PERMISSION_DENIED", 404: "NOT_FOUND", 409: "ALREADY_EXISTS",
  412: "FAILED_PRECONDITION", 429: "RESOURCE_EXHAUSTED", 500: "INTERNAL", 501: "UNIMPLEMENTED", 503: "UNAVAILABLE",
};

export class LumeoServerHttp {
  public static readonly TIMEOUT_MS = 15_000;

  public constructor(private readonly token: (fresh: boolean) => Promise<string | null>,
    private readonly base: string = (import.meta.env?.VITE_LUMEO_SERVER_URL as string | undefined)?.trim() || DEFAULT_LUMEO_SERVER,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}

  public async call<T = Record<string, unknown>>(path: string, body: Record<string, unknown> = {}): Promise<T> {
    if (!/^\/[a-z0-9/-]{1,80}$/.test(path)) throw new LumeoServerError("INVALID_ARGUMENT", "BAD_PATH");
    if (!this.base) throw new LumeoServerError("NOT_FOUND", "SERVER_NOT_CONFIGURED");
    // A token Firebase considers expired is refreshed once, as getIdToken(true) on Android.
    for (const fresh of [false, true]) {
      const token = await this.token(fresh).catch(() => null);
      if (!token) throw new LumeoServerError("UNAUTHENTICATED", "SIGN_IN_REQUIRED");
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), LumeoServerHttp.TIMEOUT_MS);
      let response: Response;
      try {
        response = await this.fetcher(`${this.base}${path}`, { method: "POST", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      } catch { throw new LumeoServerError("UNAVAILABLE", "NETWORK"); }
      finally { clearTimeout(timer); }
      const text = await response.text().catch(() => "");
      let answer: Record<string, unknown> = {};
      try { answer = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { /* an HTML error page: the status says enough */ }
      if (response.ok) return answer as T;
      const error = (answer.error ?? null) as { status?: unknown; message?: unknown } | null;
      const code = typeof error?.status === "string" && /^[A-Z_]{3,40}$/.test(error.status) ? error.status : STATUS_BY_HTTP[response.status] ?? "UNAVAILABLE";
      if (code === "UNAUTHENTICATED" && !fresh) continue;
      throw new LumeoServerError(code, typeof error?.message === "string" ? error.message : code);
    }
    throw new LumeoServerError("UNAUTHENTICATED", "SIGN_IN_REQUIRED");
  }
}
