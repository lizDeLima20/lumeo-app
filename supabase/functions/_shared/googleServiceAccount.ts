import { base64url } from "./base64url.ts";

/** The fields used from a Google service account key (JSON), kept only in Supabase's secrets. */
export interface ServiceAccountKey { client_email: string; private_key: string; token_uri?: string }

export function parseServiceAccount(raw: string | undefined | null): ServiceAccountKey | null {
  if (!raw?.trim()) return null;
  try {
    const key = JSON.parse(raw) as Partial<ServiceAccountKey>;
    return typeof key.client_email === "string" && typeof key.private_key === "string" && key.private_key.includes("PRIVATE KEY") ? key as ServiceAccountKey : null;
  } catch { return null; }
}

/**
 * An OAuth access token for a service account (the JWT bearer grant Google documents for
 * server-to-server calls), kept until shortly before it expires. The private key never leaves
 * the function: only the signed assertion goes to Google.
 */
export class GoogleAccessToken {
  private cached: { token: string; until: number } | null = null;

  public constructor(private readonly key: ServiceAccountKey, private readonly scopes: readonly string[], private readonly fetcher: typeof fetch = fetch, private readonly now: () => number = Date.now) {}

  public async get(): Promise<string> {
    if (this.cached && this.cached.until > this.now()) return this.cached.token;
    const audience = this.key.token_uri ?? "https://oauth2.googleapis.com/token";
    const assertion = await signAssertion(this.key, this.scopes, audience, Math.floor(this.now() / 1000));
    const response = await this.fetcher(audience, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString() });
    if (!response.ok) throw new Error(`GOOGLE_TOKEN_${response.status}`);
    const body = await response.json() as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error("GOOGLE_TOKEN_EMPTY");
    this.cached = { token: body.access_token, until: this.now() + Math.max(60, (body.expires_in ?? 3600) - 300) * 1000 };
    return body.access_token;
  }
}

export async function signAssertion(key: ServiceAccountKey, scopes: readonly string[], audience: string, issuedAt: number): Promise<string> {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iss: key.client_email, scope: scopes.join(" "), aud: audience, iat: issuedAt, exp: issuedAt + 3600 }));
  const pem = key.private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), char => char.charCodeAt(0));
  const signer = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, new TextEncoder().encode(`${header}.${claims}`)));
  return `${header}.${claims}.${base64url(signature)}`;
}
