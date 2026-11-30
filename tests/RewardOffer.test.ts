import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";

/* The rewarded-ad offer, simplified: the operation as title, one sentence saying continuing plays a
   rewarded ad, a purple Continuar, a gold Seja Premium with a crown, an X - and the rules untouched. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const prompts = read("src/views/RewardPrompts.ts"), css = read("src/styles/home.css");
const catalogs = { "pt-BR": PT_BR, "pt-PT": PT_PT, "en-US": EN_US, es: ES } as Record<string, Record<string, string>>;

describe("Oferta de anúncio premiado", () => {
  it("títulos da operação, como pedidos", () => {
    assert.equal(PT_BR["ads.offer.titleLink"], "Adicionar link");
    assert.equal(PT_BR["ads.offer.titleDownload"], "Baixar livro");
    assert.equal(PT_BR["ads.offer.continue"], "Continuar");
    assert.equal(PT_BR["ads.offer.premium"], "Seja Premium");
    assert.equal(PT_BR["ads.offer.premiumNote"], "Sem vídeos obrigatórios");
  });

  it("consentimento explícito: em todo idioma, o texto diz que continuar exibe um anúncio premiado", () => {
    const ad = { "pt-BR": /anúncio premiado/, "pt-PT": /anúncio com recompensa/, "en-US": /rewarded ad/, es: /anuncio con recompensa/ } as Record<string, RegExp>;
    for (const [locale, catalog] of Object.entries(catalogs)) for (const kind of ["Link", "Download", "Local", "Audio"]) {
      assert.match(catalog[`ads.offer.body${kind}`]!, ad[locale]!, `${locale} ${kind}`);
      assert.ok(catalog[`ads.offer.title${kind}`], `${locale} title ${kind}`);
    }
    for (const catalog of Object.values(catalogs)) for (const key of ["ads.offer.continue", "ads.offer.premium", "ads.offer.premiumNote", "ads.offer.close"]) assert.ok(catalog[key], key);
  });

  it("as respostas continuam as mesmas três: Continuar = assistir, Premium = premium, X/Esc/fora = depois", () => {
    assert.match(prompts, /const go = \{ label: i18n\.t\("ads\.offer\.continue"\), value: "watch" as const \};/);
    for (const kind of ["Audio", "Download", "Link"]) assert.match(prompts, new RegExp(`ads\\.offer\\.title${kind}[\\s\\S]{0,260}primary: go, premium: "premium", dismissed: "later"`), kind);
    assert.match(prompts, /close\.addEventListener\("click", \(\) => choose\(spec\.dismissed\)\);/);
    assert.match(prompts, /dialog\.addEventListener\("cancel", event => \{ event\.preventDefault\(\); choose\(spec\.dismissed\); \}\);/);
    assert.match(prompts, /if \(event\.target === dialog\) choose\(spec\.dismissed\);/);
    assert.match(prompts, /close\.focus\(\{ preventScroll: true \}\);/, "Enter nunca inicia um vídeo por engano");
    assert.doesNotMatch(prompts, /ads\.video\.later/, "sem \"Agora não\"");
    // RewardGate decides everything else, as before.
    const gate = read("src/monetization/RewardGate.ts");
    assert.match(gate, /if \(choice === "premium"\) prompts\.openPremium\(\);\s*if \(choice !== "watch"\) return false;/);
  });

  it("arquivo do aparelho: só Continuar ou fechar, sem Premium (como antes); o limite só nos links", () => {
    assert.match(prompts, /if \(kind === "local"\) return this\.panel<RewardPromptChoice>\(\{ title: i18n\.t\("ads\.offer\.titleLocal"\), body: i18n\.t\("ads\.offer\.bodyLocal"\), primary: go, dismissed: "later" \}\);/);
    assert.equal(prompts.split('i18n.t("ads.link.left"').length - 1, 1);
  });

  it("limite atingido e avisos no mesmo padrão; sem vídeo disponível, o caminho sem vídeos", () => {
    assert.match(prompts, /premium: "premium", secondary: \{ label: i18n\.t\("ads\.limit\.local"\), value: "local" \}, dismissed: "close"/);
    assert.match(prompts, /notice === "unavailable" \? \{ premium: "premium" as const \}/);
    assert.match(prompts, /text\.textContent = I18nManager\.shared\.t\("ads\.video\.loading"\)/, "o \"Preparando o vídeo…\" continua");
  });

  it("visual: Premium dourado com coroa, compacto, claro e escuro", () => {
    assert.match(prompts, /button\.append\(crownIcon\(\), label\)/);
    assert.match(css, /\.reward-dialog__premium \{[^}]*background: linear-gradient\(180deg, #f8e7b6, #e9c874\)/);
    assert.match(css, /:root\[data-theme="dark"\] \.reward-dialog__premium \{/);
    assert.match(css, /\.reward-dialog__panel \{ display: grid; gap: \.7rem; width: min\(22\.5rem, 100%\) !important;/);
    assert.match(css, /\.reward-dialog__panel p\.reward-dialog__detail \{[^}]*font-size: \.78rem;/);
  });
});
