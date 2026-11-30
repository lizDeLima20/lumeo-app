import { Capacitor } from "@capacitor/core";
import { MONETIZATION } from "./MonetizationConfig";

/**
 * Advertising on the Lumeo Web (Google AdSense; Google Ad Manager prepared for later). Entirely
 * separate from AdMob on Android, which is not touched: AdsController and LumeoAdsPlugin stay as they
 * are. OFF until the domain and the ad accounts are approved: every one of the conditions below must
 * hold, or nothing is loaded and no slot is drawn. See docs/LUMEO_WEB_MONETIZATION.md.
 */
export interface WebAdsConfig {
  readonly enabled: boolean;
  /** AdSense publisher id, "ca-pub-" + 16 digits. */
  readonly client: string | null;
  /** The responsive banner's ad unit (data-ad-slot). */
  readonly bannerSlot: string | null;
  /** Why it is off (for diagnostics; never shown to readers). */
  readonly reason: "OK" | "NATIVE_APP" | "OFF" | "NO_CLIENT" | "NO_SLOT" | "DOMAIN_NOT_APPROVED";
}

/** Read once from the build: VITE_WEB_ADS=adsense, VITE_ADSENSE_CLIENT, VITE_ADSENSE_BANNER_SLOT, VITE_WEB_ADS_DOMAIN_APPROVED=true. */
export function webAdsConfig(env: Record<string, unknown> = (import.meta.env ?? {}) as Record<string, unknown>, native: boolean = Capacitor.isNativePlatform()): WebAdsConfig {
  const text = (key: string): string => typeof env[key] === "string" ? (env[key] as string).trim() : "";
  const off = (reason: WebAdsConfig["reason"]): WebAdsConfig => ({ enabled: false, client: null, bannerSlot: null, reason });
  if (native) return off("NATIVE_APP");
  if (text("VITE_WEB_ADS") !== "adsense") return off("OFF");
  const client = text("VITE_ADSENSE_CLIENT"), slot = text("VITE_ADSENSE_BANNER_SLOT");
  if (!/^ca-pub-\d{16}$/.test(client)) return off("NO_CLIENT");
  if (!/^\d{6,12}$/.test(slot)) return off("NO_SLOT");
  if (text("VITE_WEB_ADS_DOMAIN_APPROVED") !== "true") return off("DOMAIN_NOT_APPROVED");
  return { enabled: true, client, bannerSlot: slot, reason: "OK" };
}

/** What a screen tells the policy about itself. */
export interface AdContext {
  readonly route: string;
  readonly premium: boolean;
  /** The person's consent choice was collected (Google's certified CMP where the law requires it). */
  readonly consentReady: boolean;
  /** For Community pages: the work shown was approved by moderation (published) and its author is active. */
  readonly approvedContent?: boolean;
}

/** Screens where a web banner MAY appear: the Android browsing screens plus the Community's public, approved pages. */
export const WEB_AD_ROUTES: readonly string[] = [...MONETIZATION.adRoutes, "community", "community-work", "community-author"];
/** Never: reading, writing, editing, publishing, moderating, paying, account and legal screens. */
export const WEB_AD_FORBIDDEN_ROUTES: readonly string[] = ["reader", "studio", "my-works", "community-moderation", "edit-book", "import", "premium", "settings",
  "login", "register", "privacy", "onboarding", "device-conflict", "catalog-admin"];

/**
 * Where a web banner may be drawn. Conservative by default: anything not explicitly allowed is not.
 * - never with Premium (both platforms: Premium removes ads);
 * - never before the consent choice;
 * - never on reading/editing screens or in dialogs (the slot is in the page flow, never over content);
 * - on Community pages only next to approved content (published work, active author).
 */
export function webAdAllowed(config: WebAdsConfig, context: AdContext): boolean {
  if (!config.enabled || context.premium || !context.consentReady) return false;
  if (WEB_AD_FORBIDDEN_ROUTES.includes(context.route) || !WEB_AD_ROUTES.includes(context.route)) return false;
  if (context.route.startsWith("community") && context.route !== "community" && context.approvedContent !== true) return false;
  return true;
}

/**
 * The one responsive banner: an AdSense <ins> in the page flow, after the screen's content, with a
 * small "Publicidade" label. Returns null (and loads nothing) whenever webAdAllowed says no. The
 * AdSense script is added once, only after the first allowed slot.
 */
export class WebAdSlot {
  private static loaded = false;

  public constructor(private readonly config: WebAdsConfig = webAdsConfig(), private readonly label = "Publicidade") {}

  public render(context: AdContext): HTMLElement | null {
    if (!webAdAllowed(this.config, context)) return null;
    const box = document.createElement("aside");
    box.className = "web-ad"; box.setAttribute("aria-label", this.label);
    const caption = document.createElement("span"); caption.className = "web-ad__label"; caption.textContent = this.label;
    const slot = document.createElement("ins");
    slot.className = "adsbygoogle web-ad__slot"; slot.style.display = "block";
    slot.dataset.adClient = this.config.client!; slot.dataset.adSlot = this.config.bannerSlot!;
    slot.dataset.adFormat = "auto"; slot.dataset.fullWidthResponsive = "true";
    box.append(caption, slot);
    WebAdSlot.load(this.config.client!);
    queueMicrotask(() => { try { ((window as unknown as { adsbygoogle?: unknown[] }).adsbygoogle ??= []).push({}); } catch { /* blocked: the page stays as it is */ } });
    return box;
  }

  private static load(client: string): void {
    if (WebAdSlot.loaded) return;
    WebAdSlot.loaded = true;
    const script = document.createElement("script");
    script.async = true; script.crossOrigin = "anonymous";
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
    document.head.append(script);
  }
}
