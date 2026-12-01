/**
 * CORS for Lumeo's functions when the Lumeo Web calls them from a browser (lumeoreader.com, and the
 * original lumeo-livros.vercel.app). The Android app calls them natively, with no Origin header:
 * its requests pass through exactly as before. Only the sites listed here get CORS headers, so no
 * other site's page can read the answers; every route still checks the Firebase sign-in itself.
 *
 * LUMEO_WEB_ORIGINS (a function secret, comma separated) replaces the default list.
 */
export const DEFAULT_WEB_ORIGINS: readonly string[] = ["https://lumeoreader.com", "https://www.lumeoreader.com", "https://lumeo-livros.vercel.app"];

const ORIGIN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$|^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/;

/** The configured list, checked: only https sites (and localhost for development), no paths, no wildcards. */
export function webOrigins(configured: string | undefined): readonly string[] {
  const values = (configured ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  const valid = values.filter(value => ORIGIN.test(value));
  return valid.length ? [...new Set(valid)] : DEFAULT_WEB_ORIGINS;
}

const ALLOW_HEADERS = "authorization, content-type, x-client-info, apikey";
const ALLOW_METHODS = "GET, POST, OPTIONS";

/** The handler, answering browsers from the allowed sites; everything else unchanged. */
export function withCors(handler: (request: Request) => Promise<Response>, origins: readonly string[]): (request: Request) => Promise<Response> {
  const allowed = new Set(origins);
  return async request => {
    const origin = request.headers.get("origin");
    // Android (native HTTP) and server-to-server calls: exactly as before.
    if (!origin) return handler(request);
    const permitted = allowed.has(origin.toLowerCase());
    if (request.method === "OPTIONS") {
      return new Response(null, { status: permitted ? 204 : 403, headers: permitted ? {
        "access-control-allow-origin": origin, "access-control-allow-methods": ALLOW_METHODS, "access-control-allow-headers": ALLOW_HEADERS,
        "access-control-max-age": "86400", vary: "Origin",
      } : { vary: "Origin" } });
    }
    const response = await handler(request);
    const headers = new Headers(response.headers);
    headers.append("vary", "Origin");
    if (permitted) headers.set("access-control-allow-origin", origin);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}
