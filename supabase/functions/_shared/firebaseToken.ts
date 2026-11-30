import { ApiError } from "./http.ts";
import { fromBase64url } from "./base64url.ts";

/** Google's public keys for Firebase ID tokens (JWK), rotated by Google every few hours. */
export const FIREBASE_KEYS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const SKEW_MS = 60_000;

export interface FirebaseUser { uid: string; email: string | null; emailVerified: boolean; authTime: number; issuedAt: number }
export interface TokenVerifier { verify(token: string): Promise<FirebaseUser> }

/**
 * Checks a Firebase ID token the way Firebase documents for third-party JWT libraries: RS256
 * signed by one of Google's current keys, issued for this Firebase project (aud and iss), not
 * expired, not from the future, with a user id. Nothing from the app is trusted before this.
 */
export class FirebaseTokenVerifier implements TokenVerifier {
  private keys: { byId: Map<string, CryptoKey>; until: number; loadedAt: number } | null = null;

  public constructor(private readonly projectId: string, private readonly fetcher: typeof fetch = fetch, private readonly now: () => number = Date.now) {}

  public async verify(token: string): Promise<FirebaseUser> {
    const parts = token.split(".");
    if (parts.length !== 3 || !this.projectId) throw invalid();
    let header: { alg?: string; kid?: string }, claims: Record<string, unknown>;
    try {
      header = JSON.parse(new TextDecoder().decode(fromBase64url(parts[0]!)));
      claims = JSON.parse(new TextDecoder().decode(fromBase64url(parts[1]!)));
    } catch { throw invalid(); }
    if (header.alg !== "RS256" || !header.kid) throw invalid();
    const key = await this.key(header.kid);
    const signed = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64url(parts[2]!) as BufferSource, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!signed) throw invalid();
    const now = this.now(), seconds = (name: string) => typeof claims[name] === "number" ? (claims[name] as number) * 1000 : NaN;
    const exp = seconds("exp"), iat = seconds("iat"), authTime = seconds("auth_time");
    if (claims.aud !== this.projectId || claims.iss !== `https://securetoken.google.com/${this.projectId}`) throw invalid();
    if (!(exp > now) || !(iat <= now + SKEW_MS) || !(authTime <= now + SKEW_MS)) throw invalid();
    const uid = claims.sub;
    if (typeof uid !== "string" || !uid || uid.length > 128) throw invalid();
    return { uid, email: typeof claims.email === "string" ? claims.email : null, emailVerified: claims.email_verified === true, authTime: authTime / 1000, issuedAt: iat / 1000 };
  }

  /** A key Google publishes now; an unknown id fetches the list again (keys rotate), at most once a
   *  minute, so tokens with made-up ids cannot turn every request into a call to Google. */
  private async key(id: string): Promise<CryptoKey> {
    const stale = !this.keys || this.keys.until <= this.now();
    if (stale || (!this.keys!.byId.has(id) && this.now() - this.keys!.loadedAt >= 60_000)) await this.load();
    const key = this.keys?.byId.get(id);
    if (!key) throw invalid();
    return key;
  }

  private async load(): Promise<void> {
    let response: Response;
    try { response = await this.fetcher(FIREBASE_KEYS_URL); } catch { throw new ApiError("UNAVAILABLE", "AUTH_KEYS_UNAVAILABLE"); }
    if (!response.ok) throw new ApiError("UNAVAILABLE", "AUTH_KEYS_UNAVAILABLE");
    const body = await response.json() as { keys?: Array<JsonWebKey & { kid?: string }> };
    const byId = new Map<string, CryptoKey>();
    for (const jwk of body.keys ?? []) {
      if (!jwk.kid || jwk.kty !== "RSA" || !jwk.n || !jwk.e) continue;
      byId.set(jwk.kid, await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
    }
    const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1] ?? 3600);
    this.keys = { byId, until: this.now() + Math.min(Math.max(maxAge, 60), 6 * 3600) * 1000, loadedAt: this.now() };
  }
}

const invalid = () => new ApiError("UNAUTHENTICATED", "INVALID_TOKEN");

/** The Firebase ID token the app sends as "Authorization: Bearer ...". */
export function bearer(request: Request): string {
  const match = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(request.headers.get("authorization") ?? "");
  if (!match) throw new ApiError("UNAUTHENTICATED", "SIGN_IN_REQUIRED");
  return match[1]!;
}
