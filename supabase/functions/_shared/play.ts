import type { PlayProductPurchase, PlaySubscription } from "./entitlement.ts";
import type { GoogleAccessToken } from "./googleServiceAccount.ts";

export const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const PLAY_API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

/** purchases.subscriptionsv2.get: the fields entitlement.ts reads, plus the purchase it replaced. */
export type PlaySubscriptionV2 = PlaySubscription & { linkedPurchaseToken?: string };
export interface VoidedPurchase { purchaseToken?: string; voidedTimeMillis?: string; voidedReason?: number; voidedSource?: number }
export interface VoidedPage { voidedPurchases?: VoidedPurchase[]; tokenPagination?: { nextPageToken?: string } }

/** What the functions ask Google Play. Every call is made with the service account's token. */
export interface PlayApi {
  /** Whether the service account can obtain a token now (credentials present and accepted). */
  ready(): Promise<boolean>;
  subscription(token: string): Promise<PlaySubscriptionV2>;
  product(productId: string, token: string): Promise<PlayProductPurchase>;
  acknowledgeSubscription(productId: string, token: string): Promise<void>;
  acknowledgeProduct(productId: string, token: string): Promise<void>;
  /** Refunded, charged back or revoked purchases (subscriptions included) since startTime. */
  voided(startTime: number, pageToken?: string): Promise<VoidedPage>;
}

/** Google Play answered with an error status (404/410: no such purchase token). */
export class PlayError extends Error {
  public constructor(public readonly httpStatus: number) { super(`PLAY_${httpStatus}`); }
}

export class HttpPlayApi implements PlayApi {
  public constructor(private readonly packageName: string, private readonly token: GoogleAccessToken | null, private readonly fetcher: typeof fetch = fetch) {}

  public async ready(): Promise<boolean> {
    if (!this.token) return false;
    try { await this.token.get(); return true; } catch { return false; }
  }
  public subscription(token: string) { return this.call<PlaySubscriptionV2>(`purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`); }
  public product(productId: string, token: string) { return this.call<PlayProductPurchase>(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`); }
  public async acknowledgeSubscription(productId: string, token: string) { await this.call(`purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, "POST"); }
  public async acknowledgeProduct(productId: string, token: string) { await this.call(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, "POST"); }
  public voided(startTime: number, pageToken?: string) {
    const query = new URLSearchParams({ startTime: String(startTime), maxResults: "1000", type: "1" });
    if (pageToken) query.set("token", pageToken);
    return this.call<VoidedPage>(`purchases/voidedpurchases?${query}`);
  }

  private async call<T>(path: string, method: "GET" | "POST" = "GET"): Promise<T> {
    if (!this.token) throw new PlayError(503);
    const response = await this.fetcher(`${PLAY_API}/${encodeURIComponent(this.packageName)}/${path}`, {
      method, headers: { authorization: `Bearer ${await this.token.get()}`, ...(method === "POST" ? { "content-type": "application/json" } : {}) }, body: method === "POST" ? "{}" : undefined,
    });
    if (!response.ok) throw new PlayError(response.status);
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}
