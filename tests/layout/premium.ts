// The real Lumeo Premium screen and stylesheets, with Google Play's answer simulated: ?locale=es&theme=dark&price=US$ 9.99&state=free|premium|nooffer|billingerror|paused
// &consent=required|not-required|noads: what Google's consent says about "Privacy and ads" (the real AdsController decides).
import "../../src/styles/reset.css"; import "../../src/styles/variables.css"; import "../../src/styles/base.css"; import "../../src/styles/layout.css"; import "../../src/styles/components.css"; import "../../src/styles/home.css";
import { I18nManager, type SupportedLocale } from "../../src/i18n/I18nManager";
import { AdsController } from "../../src/monetization/AdsController";
import { PremiumView } from "../../src/views/PremiumView";

const params = new URLSearchParams(location.search), locale = params.get("locale") as SupportedLocale, mode = params.get("state") ?? "free";
(I18nManager.shared as unknown as { repository: unknown }).repository = { load: async () => locale, save: async () => undefined };
await I18nManager.shared.initialize(locale);
document.documentElement.dataset.theme = params.get("theme") ?? "light";
const log: string[] = []; (window as unknown as { premiumLog: string[] }).premiumLog = log;
const current = mode === "premium" ? { status: "premium", source: "play_subscription", expiresAt: "2027-10-31T00:00:00Z", offline: false } : { status: "free", source: null, expiresAt: null, offline: false };
const manager = { available: true, current, premium: mode === "premium", subscribe: (listener: (value: unknown) => void) => { listener(current); return () => undefined; },
  annualOffer: async () => mode === "billingerror" ? Promise.reject(Object.assign(new Error("BILLING_UNAVAILABLE_3"), { code: "BILLING_UNAVAILABLE_3" })) : mode === "nooffer" ? null : { productId: "lumeo_premium", offerToken: "t", price: params.get("price") ?? "R$ 24,99", currencyCode: "BRL" }, refresh: async () => current,
  // "paused": Lumeo's server cannot confirm purchases now, so nothing is sold.
  purchaseHealth: async () => mode === "paused" ? { purchasesEnabled: false, reason: "PLAY_UNAVAILABLE" } : { purchasesEnabled: true },
  purchase: async (offer: { offerToken: string }) => { log.push(`purchase:${offer.offerToken}`); return { premium: false, pending: true }; }, restore: async () => { log.push("restore"); return current; }, manage: async () => { log.push("manage"); } };
const consent = params.get("consent") ?? "noads";
const adsPlugin = { prepare: async () => { log.push("prepare"); return { enabled: consent !== "noads", canRequestAds: true, privacyOptionsRequired: consent === "required", rewardsRequired: false, bannerHeight: 50 }; },
  privacyOptions: async () => { log.push("privacy"); return {}; }, showBanner: async () => ({ height: 0 }), hideBanner: async () => undefined, destroyBanner: async () => undefined, showRewarded: async () => ({ earned: false }) };
const ads = new AdsController(manager as never, adsPlugin as never);
document.getElementById("app")!.append(new PremiumView(manager as never, () => log.push("back"), () => params.get("videos") === "1",
  { available: () => ads.privacyOptionsAvailable(), open: () => ads.openPrivacyOptions() }).render());
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 300);
