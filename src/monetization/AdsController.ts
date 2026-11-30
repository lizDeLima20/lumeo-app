import { MONETIZATION } from "./MonetizationConfig";
import { LumeoAds } from "./NativeMonetization";
import type { PremiumManager } from "./PremiumManager";
import { READER_AD_RESERVE_EVENT, setReaderAdHost } from "./ReaderAdSlot";

type Ads = Pick<typeof LumeoAds.plugin, "prepare" | "showBanner" | "hideBanner" | "destroyBanner" | "showRewarded" | "privacyOptions">;

/** Anything the WebView draws over the page: the native banner sits above the WebView, so it steps aside. */
const OVERLAYS = "dialog[open]:not(.drive-details), [aria-modal=\"true\"], .mobile-navigation--open, .audiobook-full-player.is-open, "
  // The readers' panels rise over the page (a sheet from the bottom on phones): the banner gives them its place.
  + ".study-panel--open, .study-lookup-panel--open, .navigation-panel--open, .study-notebook-view--open, .chapter-study-view--open";
/** The reader's menu (settings). On phones it is a sheet from the bottom: it rises by the banner's
 *  height and the banner takes the strip left below it. On wider screens it is a side panel: no banner. */
const READER_MENU = ".reader-settings--open";
const MENU_SHEET = "(max-width: 40rem)";
/** A synopsis is a whole page drawn as a dialog: it covers the navigation, and has room for the banner. */
const FULL_PAGE = ".drive-details[open]";

/**
 * The free plan's banner: on the browsing screens (MONETIZATION.adRoutes), above the bottom
 * navigation, and in the readers only where ReaderAdSlot finds free space. Consent comes first, and is
 * only asked of someone who can see ads. Never with Premium, and never in a release build without
 * real ad ids (the native side reports it as disabled).
 */
export class AdsController {
  private ready = false;
  private rewardsRequired = false;
  /** Test APKs only: the video rules run on the device, with Google's test rewarded unit. */
  private rewardsPreview = false;
  /** Google's consent form asks for a way to review the choice (where the law requires it). */
  private privacyOptionsRequired = false;
  private bannerHeight = 0;
  private preparing: Promise<void> | null = null;
  private prepared = false;
  private route: string | null = null;
  private shown = false;
  private readerSlot = false;
  /** The band (px) a book's pages keep free below their text for the banner; -1 before the first update. */
  private reserve = -1;
  /** Bumped on every update, so a banner that finishes loading after the route changed is hidden. */
  private generation = 0;
  public constructor(private readonly premium: PremiumManager, private readonly ads: Ads | null = LumeoAds.available ? LumeoAds.plugin : null,
    private readonly root: HTMLElement = document.documentElement) {}

  public async start(): Promise<void> {
    if (!this.ads) return;
    this.premium.subscribe(() => void this.update());
    // Banners are for the free plan only: Premium has no ads at all (decision of 2026-11-26).
    setReaderAdHost({ height: () => this.adsAllowed() ? this.bannerHeight : 0, inset: () => this.safeInset(), show: () => { this.readerSlot = true; void this.update(); }, hide: () => { this.readerSlot = false; void this.update(); } });
    const layer = (): string => `${this.overlayOpen()}|${Boolean(document.querySelector(FULL_PAGE))}|${this.menuSheet()}`;
    let covered = layer();
    if (typeof MutationObserver !== "undefined") new MutationObserver(() => { const now = layer(); if (now !== covered) { covered = now; void this.update(); } }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "class", "aria-modal"] });
    // Consent is asked only of someone who can see ads: never of a Premium account.
    if (!this.premium.premium) await this.prepare();
  }
  /** The free plan's ads may show: a build with ads, consent given, and no Premium. */
  private adsAllowed(): boolean { return this.ready && !this.premium.premium; }
  public routeChanged(route: string | null): void { this.route = route; this.readerSlot = false; void this.update(); }

  /** Consent and SDK, once, the first time the app can show a banner (any account). */
  public async prepare(): Promise<void> {
    if (!this.ads || this.prepared) return;
    this.preparing ??= this.ads.prepare().catch(() => ({ enabled: false, canRequestAds: false, privacyOptionsRequired: false, rewardsRequired: false, rewardsPreview: false, bannerHeight: 0 })).then(prepared => {
      this.prepared = true; this.ready = prepared.enabled && prepared.canRequestAds;
      this.privacyOptionsRequired = prepared.enabled && prepared.privacyOptionsRequired === true;
      this.rewardsRequired = Boolean(prepared.rewardsRequired); this.rewardsPreview = this.rewardsRequired && prepared.rewardsPreview === true; this.bannerHeight = prepared.bannerHeight ?? 0;
    });
    await this.preparing;
    void this.update();
  }
  /**
   * Whether "Privacy and ads" applies: only in a build with ads, where Google's consent form says a way
   * to review it is required. Premium sees no ads, so there is nothing for it to review.
   */
  public async privacyOptionsAvailable(): Promise<boolean> {
    if (!this.ads || this.premium.premium) return false;
    await this.prepare();
    return this.privacyOptionsRequired;
  }
  /** Google's form to review the consent; refused where it does not apply. */
  public async openPrivacyOptions(): Promise<void> {
    if (!this.ads || !await this.privacyOptionsAvailable()) throw Object.assign(new Error("PRIVACY_OPTIONS_NOT_REQUIRED"), { code: "PRIVACY_OPTIONS_NOT_REQUIRED" });
    await this.ads.privacyOptions();
  }
  /** Whether this build's free plan needs videos for downloads and links. */
  public get requiresRewards(): boolean { return this.rewardsRequired; }
  /** A test APK previewing the video rules on the device (no server): never a store build. */
  public get previewsRewards(): boolean { return this.rewardsPreview; }

  public readonly videos = {
    ensureReady: async (): Promise<boolean> => { await this.prepare(); return this.ready; },
    show: (ticket: string, userTag: string): Promise<{ earned: boolean }> => this.ads ? this.ads.showRewarded({ ticket, userTag }) : Promise.reject(Object.assign(new Error("REWARDED_UNAVAILABLE"), { code: "REWARDED_UNAVAILABLE" })),
  };

  private overlayOpen(): boolean { return Boolean(document.querySelector(OVERLAYS)) || (Boolean(document.querySelector(READER_MENU)) && !this.menuSheet()); }
  /** The reader's menu is open as a bottom sheet (phones): the banner goes in the strip below it. */
  private menuSheet(): boolean {
    if (typeof document === "undefined" || !document.querySelector(READER_MENU)) return false;
    return typeof matchMedia !== "function" || matchMedia(MENU_SHEET).matches;
  }

  /** Whether the banner belongs on screen now. */
  public shouldShow(): boolean {
    if (!this.adsAllowed() || this.route === null || this.overlayOpen()) return false;
    return this.readerSlot || this.menuSheet() || MONETIZATION.adRoutes.includes(this.route);
  }

  private async update(): Promise<void> {
    if (!this.ads) return;
    this.setReserve();
    const generation = ++this.generation;
    // Premium: no banner, and no consent form or ads SDK started for it.
    if (!this.prepared && this.premium.premium) { if (this.shown) { this.shown = false; this.setHeight(0); this.setMenuHeight(0); await this.ads.hideBanner().catch(() => undefined); } return; }
    if (!this.prepared) { void this.prepare(); return; }
    if (!this.shouldShow()) { this.setMenuHeight(0); if (this.shown) { this.shown = false; this.setHeight(0); await this.ads.hideBanner().catch(() => undefined); } return; }
    const menu = this.menuSheet();
    const bottom = this.readerSlot || menu || document.querySelector(FULL_PAGE) ? this.safeInset() : Math.round(document.querySelector(".mobile-bottom-navigation")?.getBoundingClientRect().height ?? 0);
    // The menu leaves the banner's strip before the banner arrives, so it never covers a control.
    if (menu) this.setMenuHeight((this.bannerHeight || 50) + bottom);
    this.shown = true;
    const { height } = await this.ads.showBanner({ bottom }).catch(() => ({ height: 0 }));
    // The reader arrived while the banner loaded: the newer update already ran, so take the banner
    // back down here instead of leaving it over the page.
    if (generation !== this.generation && !this.shouldShow()) {
      await this.ads.hideBanner().catch(() => undefined);
      this.shown = false; this.setHeight(0); this.setMenuHeight(0); return;
    }
    this.shown = height > 0;
    // The banner Google really drew (adaptive: its height follows the screen's width).
    if (height > 0 && height !== this.bannerHeight) { this.bannerHeight = height; this.setReserve(); }
    // A reader's page is never laid out again for a banner: it only uses space already free.
    this.setHeight(this.readerSlot || menu ? 0 : height);
    this.setMenuHeight(menu && height > 0 ? height + bottom : 0);
  }
  /**
   * A book's pages keep the banner's band free below their text, so that every 5 pages the banner
   * has somewhere to go without covering a line. Only for the free plan of a build with ads: with
   * Premium, without consent or without ads the band is 0 and the pages are as they always were.
   */
  private setReserve(): void {
    const reserve = this.adsAllowed() ? Math.max(0, Math.round(this.bannerHeight)) : 0;
    if (reserve === this.reserve) return;
    const first = this.reserve < 0; this.reserve = reserve;
    this.root.style.setProperty("--lumeo-reader-ad-reserve", `${reserve}px`);
    if (!first || reserve > 0) globalThis.dispatchEvent?.(new Event(READER_AD_RESERVE_EVENT));
  }
  /** The reader's menu sheet stops this far above the screen's bottom (0: where it always was). */
  private setMenuHeight(height: number): void { this.root.style.setProperty("--lumeo-menu-ad-height", `${height}px`); }
  /** The page keeps its last items above the banner. */
  private setHeight(height: number): void { this.root.style.setProperty("--lumeo-ad-height", `${height}px`); }
  private safeInset(): number {
    if (typeof document === "undefined" || !document.body) return 0;
    const probe = document.createElement("div"); probe.style.cssText = "position:fixed;visibility:hidden;height:env(safe-area-inset-bottom,0px)";
    document.body.append(probe); const height = probe.getBoundingClientRect().height; probe.remove();
    return Math.round(height);
  }
}
