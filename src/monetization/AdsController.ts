import { MONETIZATION } from "./MonetizationConfig";
import { LumeoAds } from "./NativeMonetization";
import type { PremiumManager } from "./PremiumManager";

type Ads = Pick<typeof LumeoAds.plugin, "prepare" | "showBanner" | "hideBanner" | "destroyBanner">;

/**
 * The free plan's banner: on the browsing screens only (MONETIZATION.adRoutes), above the bottom
 * navigation, after the consent form. Never with Premium, never while reading, and never in a
 * release build without real ad ids (the native side reports it as disabled).
 */
export class AdsController {
  private ready = false;
  private route: string | null = null;
  private shown = false;
  /** Bumped on every update, so a banner that finishes loading after the route changed is hidden. */
  private generation = 0;
  public constructor(private readonly premium: PremiumManager, private readonly ads: Ads | null = LumeoAds.available ? LumeoAds.plugin : null,
    private readonly root: HTMLElement = document.documentElement) {}

  public async start(): Promise<void> {
    if (!this.ads) return;
    const prepared = await this.ads.prepare().catch(() => ({ enabled: false, canRequestAds: false }));
    this.ready = prepared.enabled && prepared.canRequestAds;
    this.premium.subscribe(() => void this.update());
  }
  public routeChanged(route: string | null): void { this.route = route; void this.update(); }

  /** Whether the banner belongs on screen now. */
  public shouldShow(): boolean {
    return this.ready && this.premium.current.status === "free" && this.route !== null && MONETIZATION.adRoutes.includes(this.route);
  }

  private async update(): Promise<void> {
    if (!this.ads) return;
    const generation = ++this.generation;
    if (this.premium.premium) { this.shown = false; this.setHeight(0); await this.ads.destroyBanner().catch(() => undefined); return; }
    if (!this.shouldShow()) { if (this.shown) { this.shown = false; this.setHeight(0); await this.ads.hideBanner().catch(() => undefined); } return; }
    const navigation = document.querySelector(".mobile-bottom-navigation")?.getBoundingClientRect().height ?? 0;
    this.shown = true;
    const { height } = await this.ads.showBanner({ bottom: Math.round(navigation) }).catch(() => ({ height: 0 }));
    // The reader (or Premium) arrived while the banner loaded: the newer update already ran, so
    // take the banner back down here instead of leaving it over the page.
    if (generation !== this.generation && !this.shouldShow()) {
      if (this.premium.premium) await this.ads.destroyBanner().catch(() => undefined); else await this.ads.hideBanner().catch(() => undefined);
      this.shown = false; this.setHeight(0); return;
    }
    this.shown = height > 0; this.setHeight(height);
  }
  /** The page keeps its last items above the banner. */
  private setHeight(height: number): void { this.root.style.setProperty("--lumeo-ad-height", `${height}px`); }
}
