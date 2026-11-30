import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { bindPremiumBadge, premiumMark } from "../src/components/PremiumBadge";
import type { PremiumState } from "../src/monetization/PremiumManager";

/* The gold PREMIUM mark: shown only with the Premium the server validated, live, in the header, both
 * readers and the audiobook player. Measured on screen by scripts/check-premium-badge.mjs. */
it("só a assinatura validada mostra o selo; gratuita, desconhecida ou expirada, não", () => {
  const state = (status: PremiumState["status"]): PremiumState => ({ status, source: null, expiresAt: null, offline: false });
  assert.equal(premiumMark(state("premium")), "active");
  assert.equal(premiumMark(state("free")), "inactive");
  assert.equal(premiumMark(state("unknown")), "inactive");
});

it("acompanha a mudança do estado sem redesenhar nada (compra, restauração, expiração)", () => {
  let listener: ((state: PremiumState) => void) | null = null; const root = { dataset: {} as Record<string, string> };
  bindPremiumBadge({ subscribe: value => { listener = value; return () => undefined; } }, root as never);
  listener!({ status: "premium", source: "play_subscription", expiresAt: "2027-01-01T00:00:00Z", offline: false }); assert.equal(root.dataset.premium, "active");
  listener!({ status: "free", source: null, expiresAt: null, offline: false }); assert.equal(root.dataset.premium, "inactive", "expired: back to free");
});

it("o mesmo selo no cabeçalho, nos dois leitores e no player de audiolivros, ao lado de Voltar/Fechar", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  assert.match(read("src/views/HeaderView.ts"), /name\.append\(this\.createElement\("span", "brand__name", "Lumeo"\),premiumBadge\("header"\)\)/);
  assert.match(read("src/views/ReaderToolbar.ts"), /wrapper\.append\(backButton, premiumBadge\("reader"\), marksButton, this\.settingsButton\);/);
  assert.match(read("src/views/ComicReaderView.ts"), /return \[back, premiumBadge\("comic"\), theme, settings, previous, next\];/);
  const audio = read("src/views/AudiobooksView.ts");
  assert.match(audio, /top\.append\(back, premiumBadge\("audio"\)\)/);
  assert.match(audio, /top\.append\(close, premiumBadge\("audio-player"\)\)/);
  assert.match(read("src/core/App.ts"), /bindPremiumBadge\(this\.premium\);/);
  const css = read("src/styles/premium-badge.css");
  assert.match(css, /\.premium-badge \{ display: none;/);
  assert.match(css, /html\[data-premium="active"\] \.premium-badge \{ display: inline-flex; \}/);
});

it("Premium não reconhecido: a assinatura que a Play deste aparelho tem é enviada ao servidor uma vez por abertura", () => {
  const billing = readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoBillingPlugin.java", "utf8");
  assert.match(billing, /if \(!entitlement\.optBoolean\("premium", false\) && owned != null && !owned\.isEmpty\(\) && !restoredThisLaunch\) \{\s*restoredThisLaunch = true; restoreOwned\(call, owned, entitlement\); return;/);
  // The server decides (Google Play and the purchase's owner); nothing on the phone grants Premium.
  assert.match(billing, /LumeoServer\.call\(getContext\(\), "\/premium\/restore", body, false/);
  // What the next test on the Phoenix will tell: counts and status codes, never a purchase token.
  assert.match(billing, /Log\.i\(TAG, "premium\.play owned=" \+ purchases\.size\(\)/);
  assert.match(billing, /Log\.i\(TAG, "premium\.restore premium=" \+/);
  assert.doesNotMatch(billing, /Log\.[iwe]\([^;]*getPurchaseToken/);
});
