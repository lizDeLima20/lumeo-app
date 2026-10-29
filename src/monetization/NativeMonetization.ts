import { Capacitor, registerPlugin, type Plugin, type PluginListenerHandle } from "@capacitor/core";

export interface ServerEntitlement { premium: boolean; source?: string | null; expiresAt?: string | null; checkedAt?: number; offline?: boolean; pending?: boolean; }
export interface PlayOffer { basePlanId?: string; offerId?: string | null; offerToken: string; price: string; period?: string; phases?: number; }
export interface PlayProduct { productId: string; title: string; kind: "subscription" | "lifetime"; offers: PlayOffer[]; }

interface LumeoBillingPlugin extends Plugin {
  products(options: { subscriptions: string[]; lifetime: string[] }): Promise<{ products: PlayProduct[] }>;
  purchase(options: { productId: string; offerToken: string }): Promise<ServerEntitlement>;
  restore(): Promise<ServerEntitlement>;
  entitlement(): Promise<ServerEntitlement>;
  cachedEntitlement(): Promise<ServerEntitlement>;
  manageSubscriptions(options: { productId?: string }): Promise<void>;
  addListener(event: "premium", listener: (value: ServerEntitlement) => void): Promise<PluginListenerHandle>;
}
interface LumeoAdsPlugin extends Plugin {
  prepare(): Promise<{ enabled: boolean; canRequestAds: boolean; privacyOptionsRequired: boolean }>;
  showBanner(options: { bottom: number }): Promise<{ height: number }>;
  hideBanner(): Promise<void>;
  destroyBanner(): Promise<void>;
  privacyOptions(): Promise<unknown>;
}

const android = (): boolean => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
export const LumeoBilling = { get available(): boolean { return android() && Capacitor.isPluginAvailable("LumeoBilling"); }, plugin: registerPlugin<LumeoBillingPlugin>("LumeoBilling") };
export const LumeoAds = { get available(): boolean { return android() && Capacitor.isPluginAvailable("LumeoAds"); }, plugin: registerPlugin<LumeoAdsPlugin>("LumeoAds") };
