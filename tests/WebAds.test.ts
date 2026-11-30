import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { WEB_AD_FORBIDDEN_ROUTES, WEB_AD_ROUTES, webAdAllowed, webAdsConfig, type WebAdsConfig } from "../src/monetization/WebAds";

/* Web advertising (AdSense), prepared and OFF: separate from AdMob, never with Premium, never before
 * consent, never on reading/editing screens, Community only next to approved content. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const on: WebAdsConfig = { enabled: true, client: "ca-pub-1234567890123456", bannerSlot: "1234567890", reason: "OK" };
const full = { VITE_WEB_ADS: "adsense", VITE_ADSENSE_CLIENT: "ca-pub-1234567890123456", VITE_ADSENSE_BANNER_SLOT: "1234567890", VITE_WEB_ADS_DOMAIN_APPROVED: "true" };

describe("Publicidade web: desligada até tudo estar aprovado", () => {
  it("sem configuração, no app Android ou sem domínio aprovado: desligada", () => {
    assert.equal(webAdsConfig({}, false).reason, "OFF");
    assert.equal(webAdsConfig(full, true).reason, "NATIVE_APP", "no Android vale só o AdMob");
    assert.equal(webAdsConfig({ ...full, VITE_WEB_ADS_DOMAIN_APPROVED: "" }, false).reason, "DOMAIN_NOT_APPROVED");
    assert.equal(webAdsConfig({ ...full, VITE_ADSENSE_CLIENT: "pub-123" }, false).reason, "NO_CLIENT");
    assert.equal(webAdsConfig({ ...full, VITE_ADSENSE_BANNER_SLOT: "" }, false).reason, "NO_SLOT");
    assert.equal(webAdsConfig(full, false).enabled, true);
  });

  it("Premium remove; sem consentimento não carrega; desligada não mostra", () => {
    assert.equal(webAdAllowed(on, { route: "library", premium: false, consentReady: true }), true);
    assert.equal(webAdAllowed(on, { route: "library", premium: true, consentReady: true }), false);
    assert.equal(webAdAllowed(on, { route: "library", premium: false, consentReady: false }), false);
    assert.equal(webAdAllowed({ ...on, enabled: false }, { route: "library", premium: false, consentReady: true }), false);
  });

  it("nunca na leitura, no Estúdio, na publicação, na moderação, em pagamento ou conta", () => {
    for (const route of WEB_AD_FORBIDDEN_ROUTES) assert.equal(webAdAllowed(on, { route, premium: false, consentReady: true, approvedContent: true }), false, route);
    assert.ok(!WEB_AD_ROUTES.some(route => WEB_AD_FORBIDDEN_ROUTES.includes(route)));
    assert.equal(webAdAllowed(on, { route: "rota-nova-qualquer", premium: false, consentReady: true }), false, "o que não está liberado não mostra");
  });

  it("Comunidade: só ao lado de conteúdo aprovado", () => {
    assert.equal(webAdAllowed(on, { route: "community", premium: false, consentReady: true }), true, "o feed só tem obras aprovadas");
    assert.equal(webAdAllowed(on, { route: "community-work", premium: false, consentReady: true }), false);
    assert.equal(webAdAllowed(on, { route: "community-work", premium: false, consentReady: true, approvedContent: false }), false);
    assert.equal(webAdAllowed(on, { route: "community-work", premium: false, consentReady: true, approvedContent: true }), true);
  });

  it("o AdMob do Android não mudou e a web não tem script de anúncio liberado na CSP", () => {
    assert.doesNotMatch(read("src/monetization/AdsController.ts"), /WebAds|adsbygoogle/);
    assert.doesNotMatch(read("src/monetization/MonetizationConfig.ts"), /adsense|web/i);
    assert.doesNotMatch(read("vercel.json"), /googlesyndication|doubleclick/, "enquanto desligada, a CSP bloqueia anúncios web");
    assert.match(read("public/app-ads.txt"), /^google\.com, pub-\d{16}, DIRECT, f08c47fec0942fa0/);
  });
});
