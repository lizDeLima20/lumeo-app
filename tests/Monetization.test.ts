import assert from "node:assert/strict";
import { it } from "node:test";
import { AdsController } from "../src/monetization/AdsController";
import { MONETIZATION } from "../src/monetization/MonetizationConfig";
import type { PlayProduct, ServerEntitlement } from "../src/monetization/NativeMonetization";
import { PremiumManager, planOffers } from "../src/monetization/PremiumManager";
import { purchaseError, statusText } from "../src/views/PremiumView";

const products: PlayProduct[] = [
  { productId: "lumeo_premium", title: "Premium", kind: "subscription", offers: [
    { basePlanId: "monthly", offerId: null, offerToken: "m", price: "US$ 4,99" },
    { basePlanId: "monthly", offerId: "intro", offerToken: "m-intro", price: "US$ 0,99", phases: 2 },
    { basePlanId: "annual", offerId: null, offerToken: "a", price: "US$ 39,99" },
  ] },
  { productId: "lumeo_premium_lifetime", title: "Vitalício", kind: "lifetime", offers: [{ offerToken: "l", price: "US$ 59,99" }] },
];
function billing(entitlement: ServerEntitlement, cached: ServerEntitlement = { premium: false }) {
  const calls: string[] = [];
  return { calls, plugin: {
    products: async () => ({ products }), purchase: async () => { calls.push("purchase"); return entitlement; }, restore: async () => { calls.push("restore"); return entitlement; },
    entitlement: async () => { calls.push("entitlement"); return entitlement; }, cachedEntitlement: async () => cached, manageSubscriptions: async () => { calls.push("manage"); },
  } };
}

it("à venda só o Premium anual, com o preço do Google Play do país de cobrança", () => {
  assert.deepEqual([...MONETIZATION.visiblePlans], ["annual"]);
  assert.deepEqual(planOffers(products).map(offer => [offer.plan, offer.productId, offer.offerToken, offer.price]), [["annual", "lumeo_premium", "a", "US$ 39,99"]]);
  assert.deepEqual(planOffers([]), [], "sem produtos no Play, nenhum plano à venda");
});

it("mensal e vitalício continuam possíveis quando forem ligados (plano base, sem oferta de entrada)", () => {
  const offers = planOffers(products, ["monthly", "annual", "lifetime"]);
  assert.deepEqual(offers.map(offer => [offer.plan, offer.offerToken, offer.price]), [["monthly", "m", "US$ 4,99"], ["annual", "a", "US$ 39,99"], ["lifetime", "l", "US$ 59,99"]]);
});

it("sem conexão, uma assinatura que passou da data volta ao plano gratuito; dentro do prazo continua", async () => {
  const day = 86_400_000;
  const expired = new PremiumManager(billing({ premium: true, source: "play_subscription", expiresAt: new Date(Date.now() - day).toISOString(), offline: true }).plugin as never);
  await expired.start();
  assert.equal(expired.current.status, "free"); assert.equal(expired.current.source, null);
  const canceledButPaid = new PremiumManager(billing({ premium: true, source: "play_subscription", expiresAt: new Date(Date.now() + day).toISOString() }).plugin as never);
  await canceledButPaid.start();
  assert.equal(canceledButPaid.premium, true);
  const hotmart = new PremiumManager(billing({ premium: true, source: "hotmart", expiresAt: null, offline: true }).plugin as never);
  await hotmart.start();
  assert.equal(hotmart.premium, true, "compradores da Hotmart não expiram");
});

it("o Premium é o que o servidor responde; o cache só serve até a resposta chegar", async () => {
  const fake = billing({ premium: false }, { premium: true, source: "play_subscription" });
  const manager = new PremiumManager(fake.plugin as never); const seen: string[] = [];
  manager.subscribe(state => seen.push(state.status));
  await manager.start();
  assert.deepEqual(seen, ["unknown", "premium", "free"]);
  assert.equal(manager.premium, false);
});

it("compra pendente não libera Premium; compra confirmada pelo servidor libera", async () => {
  const pending = new PremiumManager(billing({ premium: false, pending: true }).plugin as never);
  await pending.purchase({ plan: "annual", productId: "lumeo_premium", offerToken: "a", price: "x" });
  assert.equal(pending.premium, false);
  const paid = new PremiumManager(billing({ premium: true, source: "play_lifetime" }).plugin as never);
  await paid.purchase({ plan: "lifetime", productId: "lumeo_premium_lifetime", offerToken: "l", price: "x" });
  assert.equal(paid.premium, true); assert.equal(paid.current.source, "play_lifetime");
});

it("fora do Android (sem Play Billing) o app é gratuito e não vende nada", async () => {
  const manager = new PremiumManager(null);
  await manager.start();
  assert.equal(manager.available, false); assert.equal(manager.current.status, "free"); assert.deepEqual(await manager.offers(), []);
});

function adsFake(prepared = { enabled: true, canRequestAds: true, privacyOptionsRequired: false }) {
  const calls: string[] = [];
  return { calls, plugin: { prepare: async () => prepared, showBanner: async () => { calls.push("show"); return { height: 60 }; },
    hideBanner: async () => { calls.push("hide"); }, destroyBanner: async () => { calls.push("destroy"); } } };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const root = () => { const vars = new Map<string, string>(); return { vars, element: { style: { setProperty: (key: string, value: string) => vars.set(key, value) } } as unknown as HTMLElement }; };
Object.assign(globalThis, { document: { querySelector: () => ({ getBoundingClientRect: () => ({ height: 64 }) }) } });

it("o banner aparece só para o plano gratuito, nas telas de navegação e com consentimento", async () => {
  const premium = new PremiumManager(billing({ premium: false }).plugin as never); await premium.start();
  const ads = adsFake(), page = root(), controller = new AdsController(premium, ads.plugin as never, page.element);
  await controller.start();
  for (const route of ["reader", "comic", "audiobooks", "settings", "premium"]) { controller.routeChanged(route); await tick(); assert.equal(controller.shouldShow(), false, route); }
  controller.routeChanged("library"); await tick();
  assert.equal(controller.shouldShow(), true); assert.ok(ads.calls.includes("show")); assert.equal(page.vars.get("--lumeo-ad-height"), "60px");
  controller.routeChanged("reader"); await tick();
  assert.equal(ads.calls.at(-1), "hide"); assert.equal(page.vars.get("--lumeo-ad-height"), "0px");
  assert.deepEqual([...MONETIZATION.adRoutes], ["home", "library", "explore"]);
});

it("se o leitor abre enquanto o banner carrega, o banner sai em seguida", async () => {
  const premium = new PremiumManager(billing({ premium: false }).plugin as never); await premium.start();
  const ads = adsFake(); let release!: () => void;
  ads.plugin.showBanner = () => new Promise(resolve => { release = () => resolve({ height: 60 }); });
  const page = root(), controller = new AdsController(premium, ads.plugin as never, page.element);
  await controller.start(); controller.routeChanged("library"); await tick();
  controller.routeChanged("reader"); await tick();
  release(); await tick(); await tick();
  assert.equal(ads.calls.at(-1), "hide"); assert.equal(page.vars.get("--lumeo-ad-height"), "0px");
});

it("com Premium o banner é destruído; sem consentimento ou sem IDs reais ele nunca aparece", async () => {
  const premium = new PremiumManager(billing({ premium: true, source: "hotmart" }).plugin as never); await premium.start();
  const ads = adsFake(), controller = new AdsController(premium, ads.plugin as never, root().element);
  await controller.start(); controller.routeChanged("library"); await tick();
  assert.equal(controller.shouldShow(), false); assert.equal(ads.calls.includes("show"), false); assert.ok(ads.calls.includes("destroy"));
  for (const prepared of [{ enabled: true, canRequestAds: false, privacyOptionsRequired: false }, { enabled: false, canRequestAds: false, privacyOptionsRequired: false }]) {
    const free = new PremiumManager(billing({ premium: false }).plugin as never); await free.start();
    const fake = adsFake(prepared), blocked = new AdsController(free, fake.plugin as never, root().element);
    await blocked.start(); blocked.routeChanged("library"); await tick();
    assert.equal(blocked.shouldShow(), false); assert.equal(fake.calls.includes("show"), false);
  }
});

it("mensagens: cancelar não mostra erro; estados Premium dizem a origem", () => {
  const t = (key: string) => key;
  assert.equal(purchaseError({ code: "CANCELED" }, t), "");
  assert.equal(purchaseError({ code: "VERIFY_UNAVAILABLE" }, t), "premium.verifyFailed");
  assert.equal(purchaseError({ code: "SIGN_IN_REQUIRED" }, t), "premium.signIn");
  assert.equal(statusText({ status: "premium", source: "hotmart", expiresAt: null, offline: false }, t, d => d), "premium.activeHotmart");
  assert.equal(statusText({ status: "premium", source: "play_lifetime", expiresAt: null, offline: false }, t, d => d), "premium.activeLifetime");
  assert.equal(statusText({ status: "free", source: null, expiresAt: null, offline: true }, t, d => d), "premium.offline");
});
