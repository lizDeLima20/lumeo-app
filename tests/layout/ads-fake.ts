// The real banner controller and reader slot, with the native banner drawn as a box where Android
// would put it, so a layout check can see what it would cover. window.adTest drives it.
import { AdsController } from "../../src/monetization/AdsController";
import { PremiumManager } from "../../src/monetization/PremiumManager";
import { ReaderAdSlot, freeSpaceBelow } from "../../src/monetization/ReaderAdSlot";
import { ReaderSettingsPanel } from "../../src/views/ReaderSettingsPanel";

const HEIGHT = 50;
const box = (): HTMLElement => { let el = document.getElementById("native-banner"); if (!el) { el = document.createElement("div"); el.id = "native-banner"; el.style.cssText = `position:fixed;left:0;right:0;height:${HEIGHT}px;background:#c33;z-index:2147483646;display:none`; document.documentElement.append(el); } return el; };
const plugin = {
  prepare: async () => ({ enabled: true, canRequestAds: true, privacyOptionsRequired: false, rewardsRequired: true, bannerHeight: HEIGHT }),
  showBanner: async ({ bottom }: { bottom: number }) => { const el = box(); el.style.bottom = `${bottom}px`; el.style.display = "block"; return { height: HEIGHT }; },
  hideBanner: async () => { box().style.display = "none"; },
  destroyBanner: async () => { box().remove(); (window as unknown as { destroyed: boolean }).destroyed = true; },
  showRewarded: async () => ({ earned: true }),
};
const billing = (entitlement: object) => ({ products: async () => ({ products: [] }), entitlement: async () => entitlement, cachedEntitlement: async () => entitlement, purchase: async () => entitlement, restore: async () => entitlement, manageSubscriptions: async () => undefined, addListener: async () => undefined }) as never;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const anything: never = new Proxy(function () { /* nothing */ }, { get: (_, key) => key === "then" ? undefined : key === Symbol.iterator ? function* () { /* empty */ } : key === Symbol.toPrimitive ? () => "" : anything, apply: () => anything }) as never;

(window as unknown as { adTest: unknown }).adTest = {
  /** A comic page with room below it, the banner shown after 5 pages, then the real settings panel
   *  opened. `wired` connects the panel as ComicReaderView does; false is the old reader. */
  async comicSettings(wired: boolean) {
    const manager = new PremiumManager(billing({ premium: false })); await manager.start();
    const controller = new AdsController(manager, plugin as never); await controller.start(); controller.routeChanged("comic");
    const pageHeight = Math.round(innerHeight * .7);
    document.body.innerHTML = `<section class="reader comic-reader" data-reader-theme="paper" style="position:fixed;inset:0"><div class="comic-stage" style="position:absolute;inset:0"><div style="height:${pageHeight}px;background:#ddd">página</div></div></section>`;
    const reader = document.querySelector<HTMLElement>(".reader")!;
    const slot = new ReaderAdSlot(5, visible => reader.classList.toggle("reader--ad-visible", visible));
    const panel = new (ReaderSettingsPanel as unknown as new (...args: unknown[]) => { render(): Node; open(): void; close(): void })(
      () => ({ theme: "paper", fontFamily: "literata", fontSize: 18, lineHeight: 1.5, margin: "normal", pageMode: "single" }), false,
      anything, anything, anything, anything, anything, () => undefined, wired ? (open: boolean) => slot.controlsChanged(open) : () => undefined);
    reader.append(panel.render());
    for (let page = 1; page <= 6; page++) { slot.pageShown(page, () => innerHeight - pageHeight); await sleep(30); }
    await sleep(150);
    const before = box().style.display === "block";
    panel.open(); await sleep(450);
    const sheet = document.querySelector<HTMLElement>(".reader-settings")!.getBoundingClientRect(), banner = box().getBoundingClientRect();
    const withPanel = box().style.display === "block", covers = withPanel && sheet.bottom > banner.top + 1 && sheet.top < banner.bottom;
    panel.close(); await sleep(350);
    return { before, withPanel, covers, afterClose: box().style.display === "block", sheetBottom: Math.round(innerHeight - sheet.bottom) };
  },
  async start(route: string, premium: boolean) {
    const nav = document.createElement("nav"); nav.className = "mobile-bottom-navigation"; nav.style.height = "64px"; document.body.append(nav);
    const manager = new PremiumManager(billing(premium ? { premium: true, source: "hotmart" } : { premium: false })); await manager.start();
    const controller = new AdsController(manager, plugin as never); await controller.start();
    controller.routeChanged(route); await sleep(120);
    return controller.shouldShow();
  },
  async reader(textHeight: number, pages: number, every: number) {
    const manager = new PremiumManager(billing({ premium: false })); await manager.start();
    const controller = new AdsController(manager, plugin as never); await controller.start(); controller.routeChanged("reader");
    document.body.innerHTML = `<section class="reader" data-reader-theme="paper" style="position:fixed;inset:0"><div class="reflow-sheet--current" style="position:absolute;inset:0"><p style="margin:0;height:${textHeight}px;overflow:hidden">Texto da página</p><span class="reflow-sheet__number" style="position:absolute;bottom:4px;right:8px">12</span></div></section>`;
    const reader = document.querySelector<HTMLElement>(".reader")!, sheet = reader.firstElementChild!;
    const slot = new ReaderAdSlot(every, visible => reader.classList.toggle("reader--ad-visible", visible));
    slot.controlsChanged(false);
    for (let page = 1; page <= pages; page++) { slot.pageShown(page, () => freeSpaceBelow(sheet, ".reflow-sheet__number")); await sleep(30); }
    await sleep(120);
    const visible = box().style.display === "block", free = freeSpaceBelow(sheet, ".reflow-sheet__number"), text = sheet.querySelector("p")!.getBoundingClientRect().bottom, banner = box().getBoundingClientRect().top;
    const number = getComputedStyle(sheet.querySelector(".reflow-sheet__number")!).visibility;
    slot.pageShown(pages + 1, () => free); await sleep(80);
    return { visible, free, coversText: visible && banner < text, number, afterTurn: box().style.display === "block" };
  },
};
