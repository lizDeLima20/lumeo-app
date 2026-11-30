import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { it } from "node:test";
import { AdsController } from "../src/monetization/AdsController";
import { MONETIZATION } from "../src/monetization/MonetizationConfig";
import { I18nManager, LocaleFormatter, LocaleRepository, SUPPORTED_LOCALES, TranslationDictionary } from "../src/i18n/I18nManager";
import type { PlayOffer, PlayProduct, ServerEntitlement } from "../src/monetization/NativeMonetization";
import { PremiumManager, annualOffer } from "../src/monetization/PremiumManager";
import { premiumDate, purchaseError, statusText } from "../src/views/PremiumView";

const annual = (over: Partial<PlayOffer> = {}): PlayOffer => ({ basePlanId: "annual", offerId: null, offerToken: "a", price: "US$ 9.99", currencyCode: "USD", period: "P1Y", recurrenceMode: 1, phases: 1, ...over });
const subscription = (...offers: PlayOffer[]): PlayProduct => ({ productId: "lumeo_premium", title: "Premium", kind: "subscription", offers });
const products: PlayProduct[] = [subscription(
  { basePlanId: "monthly", offerId: null, offerToken: "m", price: "US$ 4.99", currencyCode: "USD", period: "P1M", recurrenceMode: 1, phases: 1 },
  annual({ offerId: "intro", offerToken: "a-intro", price: "US$ 0.99", phases: 2 }),
  annual(),
)];
function billing(entitlement: ServerEntitlement, cached: ServerEntitlement = { premium: false }) {
  const calls: string[] = [];
  return { calls, plugin: {
    products: async () => ({ products }), purchase: async () => { calls.push("purchase"); return entitlement; }, restore: async () => { calls.push("restore"); return entitlement; },
    entitlement: async () => { calls.push("entitlement"); return entitlement; }, cachedEntitlement: async () => cached, manageSubscriptions: async () => { calls.push("manage"); },
  } };
}

it("novas compras: só o plano anual renovável de lumeo_premium, sem oferta de entrada", () => {
  assert.deepEqual(annualOffer(products), { productId: "lumeo_premium", offerToken: "a", price: "US$ 9.99", currencyCode: "USD" });
  assert.equal(annualOffer([]), null, "sem produtos no Play, nada à venda");
});

it("ofertas mensais, pré-pagas, inválidas e de outros produtos nunca são vendidas", () => {
  const refused: Array<[string, PlayProduct]> = [
    ["mensal", subscription(annual({ basePlanId: "monthly", period: "P1M" }))],
    ["plano anual com período mensal", subscription(annual({ period: "P1M" }))],
    ["pré-pago (sem renovação)", subscription(annual({ recurrenceMode: 3 }))],
    ["recorrência limitada", subscription(annual({ recurrenceMode: 2 }))],
    ["oferta de entrada", subscription(annual({ offerId: "intro" }))],
    ["mais de uma fase", subscription(annual({ phases: 2 }))],
    ["sem preço", subscription(annual({ price: " " }))],
    ["sem moeda", subscription(annual({ currencyCode: undefined }))],
    ["sem token", subscription(annual({ offerToken: "" }))],
    ["sem dados de recorrência", subscription(annual({ recurrenceMode: undefined, period: undefined, phases: undefined }))],
    ["outro produto", { ...subscription(annual()), productId: "outro_app" }],
    ["produto antigo vitalício", { productId: "lumeo_premium_lifetime", title: "Vitalício", kind: "lifetime", offers: [{ offerToken: "l", price: "US$ 59.99" }] }],
  ];
  for (const [name, product] of refused) assert.equal(annualOffer([product]), null, name);
});

it("o preço do Billing fica intacto, em qualquer moeda e com a interface em qualquer idioma", () => {
  const prices: Array<[string, string]> = [["BRL", "R$ 25,00"], ["USD", "US$ 9.99"], ["CAD", "CA$ 13.99"], ["GBP", "£7.99"], ["EUR", "8,99 €"], ["MXN", "MX$ 179.00"], ["COP", "COP$ 39.900"], ["CLP", "CLP$ 8.990"]];
  for (const [currencyCode, price] of prices) {
    const offer = annualOffer([subscription(annual({ price, currencyCode }))])!;
    assert.equal(offer.price, price); assert.equal(offer.currencyCode, currencyCode);
    for (const locale of SUPPORTED_LOCALES) {
      const i18n = new I18nManager(new LocaleRepository({ load: async () => locale, save: async () => undefined } as never), new TranslationDictionary(), new LocaleFormatter());
      assert.ok(i18n.tIn(locale, "premium.perYear", { price: offer.price }).includes(price), `${locale} ${currencyCode}`);
    }
  }
});

it("preço e moeda só vêm do Billing: nada fixo, nada deduzido do idioma, de IP ou de VPN", () => {
  const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoBillingPlugin.java", "utf8");
  assert.match(plugin, /\.put\("price", recurring\.getFormattedPrice\(\)\)\.put\("currencyCode", recurring\.getPriceCurrencyCode\(\)\)/);
  const view = readFileSync("src/views/PremiumView.ts", "utf8"), manager = readFileSync("src/monetization/PremiumManager.ts", "utf8"), config = readFileSync("src/monetization/MonetizationConfig.ts", "utf8");
  for (const source of [view, manager, config, plugin]) {
    assert.doesNotMatch(source, /R\$\s?\d|US\$\s?\d|€\s?\d|\d\s?€|\d+[.,]99\b/, "sem preço fixo");
    assert.doesNotMatch(source, /navigator\.language|Intl\.NumberFormat|timeZone|getCountry|getSimCountryIso|ipapi|geoip/i, "sem moeda deduzida");
  }
  assert.doesNotMatch(manager + view, /localStorage|StorageService|sessionStorage/, "preço nunca fica guardado para reaparecer depois");
});

it("a data de validade segue o idioma da interface", () => {
  const iso = "2027-03-05T12:00:00Z";
  assert.equal(premiumDate(iso, "pt-BR"), "5 de março de 2027");
  assert.equal(premiumDate(iso, "pt-PT"), "5 de março de 2027");
  assert.equal(premiumDate(iso, "en-US"), "March 5, 2027");
  assert.equal(premiumDate(iso, "es"), "5 de marzo de 2027");
});

it("sem oferta, o motivo é dito e nenhum preço é inventado", async () => {
  const none = new PremiumManager({ ...billing({ premium: false }).plugin, products: async () => ({ products: [subscription(annual({ recurrenceMode: 3 }))] }) } as never);
  assert.equal(await none.annualOffer(), null);
  assert.equal(await new PremiumManager(null).annualOffer(), null);
  const t = (key: string) => key;
  assert.equal(purchaseError({ code: "OFFER_NOT_ALLOWED" }, t), "premium.noOffer");
  assert.equal(purchaseError({ code: "PRODUCT_NOT_LOADED" }, t), "premium.noOffer");
  assert.equal(purchaseError({ code: "BILLING_UNAVAILABLE_3" }, t), "premium.billingError");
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
  await pending.purchase({ productId: "lumeo_premium", offerToken: "a", price: "x", currencyCode: "USD" });
  assert.equal(pending.premium, false);
  const paid = new PremiumManager(billing({ premium: true, source: "play_lifetime" }).plugin as never);
  await paid.purchase({ productId: "lumeo_premium", offerToken: "a", price: "x", currencyCode: "USD" });
  assert.equal(paid.premium, true);
  const restored = new PremiumManager(billing({ premium: true, source: "play_lifetime" }).plugin as never);
  await restored.restore();
  assert.equal(restored.premium, true, "um vitalício antigo do Play continua restaurável"); assert.equal(restored.current.source, "play_lifetime");
});

it("pagamento pendente aprovado com o app aberto libera o Premium sem reabrir", async () => {
  let notify: (value: ServerEntitlement) => void = () => undefined;
  const fake = { ...billing({ premium: false }).plugin, addListener: async (_: string, listener: (value: ServerEntitlement) => void) => { notify = listener; } };
  const manager = new PremiumManager(fake as never); await manager.start();
  assert.equal(manager.premium, false);
  notify({ premium: true, source: "play_subscription", expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
  assert.equal(manager.premium, true);
});

it("sem resposta do servidor, nada novo vira Premium: quem é gratuito continua gratuito", async () => {
  const fake = { ...billing({ premium: false }).plugin, entitlement: async () => { throw new Error("offline"); } };
  const manager = new PremiumManager(fake as never); await manager.start();
  assert.equal(manager.premium, false); assert.equal(manager.current.offline, true);
});

it("fora do Android (sem Play Billing) o app é gratuito e não vende nada", async () => {
  const manager = new PremiumManager(null);
  await manager.start();
  assert.equal(manager.available, false); assert.equal(manager.current.status, "free"); assert.equal(await manager.annualOffer(), null);
});

function adsFake(prepared = { enabled: true, canRequestAds: true, privacyOptionsRequired: false }) {
  const calls: string[] = [];
  return { calls, plugin: { prepare: async () => prepared, showBanner: async () => { calls.push("show"); return { height: 60 }; },
    hideBanner: async () => { calls.push("hide"); }, destroyBanner: async () => { calls.push("destroy"); } } };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const root = () => { const vars = new Map<string, string>(); return { vars, element: { style: { setProperty: (key: string, value: string) => vars.set(key, value) } } as unknown as HTMLElement }; };
Object.assign(globalThis, { document: { querySelector: (selector: string) => selector.includes("mobile-bottom-navigation") ? { getBoundingClientRect: () => ({ height: 64 }) } : null } });

it("o banner aparece só para o plano gratuito, nas telas de navegação e com consentimento", async () => {
  const premium = new PremiumManager(billing({ premium: false }).plugin as never); await premium.start();
  const ads = adsFake(), page = root(), controller = new AdsController(premium, ads.plugin as never, page.element);
  await controller.start();
  for (const route of ["reader", "comic", "settings", "premium", "import"]) { controller.routeChanged(route); await tick(); assert.equal(controller.shouldShow(), false, route); }
  controller.routeChanged("library"); await tick();
  assert.equal(controller.shouldShow(), true); assert.ok(ads.calls.includes("show")); assert.equal(page.vars.get("--lumeo-ad-height"), "60px");
  controller.routeChanged("reader"); await tick();
  assert.equal(ads.calls.at(-1), "hide"); assert.equal(page.vars.get("--lumeo-ad-height"), "0px");
  assert.deepEqual([...MONETIZATION.adRoutes], ["library", "genre", "explore", "book", "audiobooks"]);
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

it("com Premium não há banner em tela nenhuma (decisão de 2026-11-26); sem consentimento ou sem IDs reais ele também nunca aparece", async () => {
  const premium = new PremiumManager(billing({ premium: true, source: "hotmart" }).plugin as never); await premium.start();
  const ads = adsFake(), controller = new AdsController(premium, ads.plugin as never, root().element);
  await controller.start();
  for (const route of ["library", "genre", "explore", "book", "audiobooks"]) { controller.routeChanged(route); await tick(); assert.equal(controller.shouldShow(), false, route); }
  assert.equal(ads.calls.includes("show"), false, "nenhum banner pedido ao SDK");
  for (const prepared of [{ enabled: true, canRequestAds: false, privacyOptionsRequired: false }, { enabled: false, canRequestAds: false, privacyOptionsRequired: false }]) {
    const free = new PremiumManager(billing({ premium: false }).plugin as never); await free.start();
    const fake = adsFake(prepared), blocked = new AdsController(free, fake.plugin as never, root().element);
    await blocked.start(); blocked.routeChanged("library"); await tick();
    assert.equal(blocked.shouldShow(), false); assert.equal(fake.calls.includes("show"), false);
  }
});

it("conta Premium não passa pelo consentimento do Google nem inicia o SDK de anúncios: ela não vê anúncios", async () => {
  const premium = new PremiumManager(billing({ premium: true, source: "play_subscription", expiresAt: new Date(Date.now() + 86_400_000).toISOString() }).plugin as never); await premium.start();
  let prepared = 0; const ads = { ...adsFake().plugin, prepare: async () => { prepared++; return { enabled: true, canRequestAds: true, privacyOptionsRequired: false }; } };
  const controller = new AdsController(premium, ads as never, root().element);
  await controller.start(); controller.routeChanged("library"); await tick(); await tick();
  assert.equal(prepared, 0, "nenhum formulário de consentimento nem SDK para o Premium");
  assert.equal(await controller.privacyOptionsAvailable(), false);
});

it("plano gratuito: consentimento e SDK uma vez só; banner nas telas de navegação", async () => {
  const free = new PremiumManager(billing({ premium: false }).plugin as never); await free.start();
  let prepared = 0; const ads = { ...adsFake().plugin, prepare: async () => { prepared++; return { enabled: true, canRequestAds: true, privacyOptionsRequired: false }; } };
  const controller = new AdsController(free, ads as never, root().element);
  await controller.start(); controller.routeChanged("library"); await tick();
  assert.equal(prepared, 1, "consent first (UMP), then the SDK - once");
  await controller.videos.ensureReady(); assert.equal(prepared, 1, "never twice");
  assert.equal(controller.shouldShow(), true);
});

it("banner em audiobooks e sinopses; em configurações e na tela Premium, não; nos leitores só quando o leitor pede", async () => {
  const premium = new PremiumManager(billing({ premium: false }).plugin as never); await premium.start();
  const controller = new AdsController(premium, adsFake().plugin as never, root().element); await controller.start();
  for (const route of ["library", "genre", "explore", "book", "audiobooks"]) { controller.routeChanged(route); assert.equal(controller.shouldShow(), true, route); }
  for (const route of ["settings", "premium", "reader", "privacy", "import"]) { controller.routeChanged(route); assert.equal(controller.shouldShow(), false, route); }
});

it("mensagens: cancelar não mostra erro; estados Premium dizem a origem", () => {
  const t = (key: string) => key;
  assert.equal(purchaseError({ code: "CANCELED" }, t), "");
  assert.equal(purchaseError({ code: "VERIFY_UNAVAILABLE" }, t), "premium.verifyFailed");
  assert.equal(purchaseError({ code: "SIGN_IN_REQUIRED" }, t), "premium.signIn");
  assert.equal(statusText({ status: "premium", source: "hotmart", expiresAt: null, offline: false }, t, d => d), "premium.activeHotmart");
  assert.equal(statusText({ status: "premium", source: "play_lifetime", expiresAt: null, offline: false }, t, d => d), "premium.activeLifetime");
  assert.equal(statusText({ status: "premium", source: "play_subscription", expiresAt: "2027-03-05T12:00:00Z", offline: false }, t, d => `até ${d}`), "até 2027-03-05T12:00:00Z");
  assert.equal(statusText({ status: "premium", source: "play_subscription", expiresAt: "lixo", offline: false }, t, d => d), "premium.activeSubscription");
  assert.equal(statusText({ status: "free", source: null, expiresAt: null, offline: true }, t, d => d), "premium.offline");
});
