import type { PluginListenerHandle } from "@capacitor/core";
import type { LumeoServerHttp } from "../platform/LumeoServerHttp";
import type { PlayProduct, PurchaseHealth, ServerEntitlement } from "./NativeMonetization";

/**
 * Premium on the Lumeo Web: the server's answer for the signed-in account (the same
 * /premium/entitlement the Android app asks), so a Premium bought on Android or Hotmart (and the
 * old site's licenses carried over) shows on the web too. The web SELLS NOTHING: no product, no
 * purchase, no link to buy elsewhere - Google Play's rules and the Android purchase flow stay as
 * they are. The last answer is kept per account only to show the status while offline.
 */
export class WebPremiumBilling {
  public constructor(private readonly server: LumeoServerHttp, private readonly account: () => Promise<string | null>,
    private readonly storage: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage !== "undefined" ? localStorage : null) {}

  private async cacheKey(): Promise<string | null> { const uid = await this.account(); return uid ? `lumeo:webPremium:${uid}` : null; }

  public async entitlement(): Promise<ServerEntitlement> {
    const value = await this.server.call<ServerEntitlement>("/premium/entitlement", {});
    const answer: ServerEntitlement = { premium: value.premium === true, source: value.source ?? null, expiresAt: value.expiresAt ?? null, checkedAt: Date.now() };
    const key = await this.cacheKey();
    try { if (key) this.storage?.setItem(key, JSON.stringify(answer)); } catch { /* private mode: no cache */ }
    return answer;
  }

  public async cachedEntitlement(): Promise<ServerEntitlement> {
    const key = await this.cacheKey();
    try {
      const value = key ? JSON.parse(this.storage?.getItem(key) ?? "null") as ServerEntitlement | null : null;
      return value ? { ...value, offline: true } : { premium: false };
    } catch { return { premium: false }; }
  }

  public restore(): Promise<ServerEntitlement> { return this.entitlement(); }
  public async products(): Promise<{ products: PlayProduct[] }> { return { products: [] }; }
  public async purchase(): Promise<ServerEntitlement> { throw new Error("PURCHASE_NOT_ON_WEB"); }
  public async health(): Promise<PurchaseHealth> { return { purchasesEnabled: false, reason: "WEB" }; }
  public async manageSubscriptions(): Promise<void> { /* managed in Google Play, on the Android device */ }
  public async addListener(): Promise<PluginListenerHandle> { return { remove: async () => undefined }; }
}
