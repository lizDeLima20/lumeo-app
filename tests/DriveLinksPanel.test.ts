import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { MONETIZATION } from "../src/monetization/MonetizationConfig";
import { PREVIEW_DOWNLOADS_PER_VIDEO } from "../src/monetization/PreviewRewardServer";

/* The Google Drive links window and the free plan's video prompts. Measured in Chrome (phone, tablet,
 * light, dark, 4 languages) by scripts/check-drive-links.mjs. */
const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8"), prompts = readFileSync("src/views/RewardPrompts.ts", "utf8");
const screens = readFileSync("src/i18n/locales/screens.ts", "utf8"), pt = readFileSync("src/i18n/locales/pt-PT.ts", "utf8"), css = readFileSync("src/styles/catalog.css", "utf8");
const policy = readFileSync("src/i18n/PrivacyPolicyContent.ts", "utf8"), backend = readFileSync("supabase/functions/_shared/rewardsService.ts", "utf8");

it("um vídeo libera 2 downloads: o número vem da configuração e é o mesmo do servidor", () => {
  assert.equal(MONETIZATION.rewardedDownloadsPerVideo, 2);
  assert.equal(PREVIEW_DOWNLOADS_PER_VIDEO, MONETIZATION.rewardedDownloadsPerVideo);
  assert.match(backend, new RegExp(`export const DOWNLOADS_PER_VIDEO = ${MONETIZATION.rewardedDownloadsPerVideo};`));
  assert.match(prompts, /const count = MONETIZATION\.rewardedDownloadsPerVideo;/);
  // O título é a operação ("Baixar livro"); o número, da configuração, vai no texto da oferta.
  assert.match(prompts, /title: i18n\.t\("ads\.offer\.titleDownload"\), body: i18n\.t\("ads\.offer\.bodyDownload", \{ count \}\)/);
  for (const text of ['e libera {count} downloads."', 'then {count} downloads are unlocked."', 'y desbloquearás {count} descargas."']) assert.ok(screens.includes(text), text);
  assert.ok(pt.includes('e desbloqueia {count} transferências."'));
  // No old number left in the texts the person reads, the privacy policy included.
  assert.doesNotMatch(screens + pt + policy, /\b5 (downloads|transferências|descargas|book downloads)/);
  assert.match(policy, /liberam 2 downloads de livros, HQs ou mangás/);
});

it("links adicionados: seção recolhida no início, com seta e contagem, e as linhas já carregadas dentro", () => {
  assert.match(view, /list\.id = "personal-drive-library-links"; list\.hidden = true; links\.hidden = true; linksToggle\.type = "button"; linksToggle\.setAttribute\("aria-expanded", "false"\); linksToggle\.setAttribute\("aria-controls", list\.id\);/);
  assert.match(view, /linksToggle\.addEventListener\("click", \(\) => \{ const open = list\.hidden; list\.hidden = !open; linksToggle\.setAttribute\("aria-expanded", String\(open\)\); \}\);/);
  assert.match(view, /linksTitle\.textContent = tr\("drive\.addedLinks", \{ count: rows\.length \}\);/);
  assert.match(view, /panel\.append\(form, note, confirm, links, close\);/);
  // Delete, restore, rename and type change still redraw the same list.
  assert.match(view, /row\.append\(folder, label, type, remove\); list\.append\(row\);/);
  assert.match(view, /row\.append\(folder, name, restore, purge\); list\.append\(row\);/);
  for (const text of ['"drive.addedLinks": "Links adicionados ({count})"', '"drive.addedLinks": "Added links ({count})"', '"drive.addedLinks": "Enlaces añadidos ({count})"']) assert.ok(screens.includes(text), text);
  assert.ok(pt.includes('"drive.addedLinks": "Links adicionados ({count})"'));
  assert.match(css, /\.personal-drive-library__links\[hidden\],\.personal-drive-library__links>\.personal-drive-library__source-list\[hidden\]\{display:none\}/);
  assert.match(css, /\.personal-drive-library__links-toggle\[aria-expanded=true\] \.personal-drive-library__links-arrow\{transform:rotate\(180deg\)\}/);
});

it("Livros, HQs e Audiobooks: alvos grandes e retangulares, a escolhida preenchida", () => {
  assert.match(css, /\.personal-drive-library__type-choice>\.personal-drive-library__type\{min-height:3rem;[^}]*border-radius:\.5rem!important;/);
  assert.match(css, /\.personal-drive-library__type-choice>\.personal-drive-library__type\[aria-checked=true\]\{[^}]*background:#7444c4!important;/);
  // The routing choice itself is unchanged: radios, kept until Adicionar or closing.
  assert.match(view, /button\.setAttribute\("role", "radio"\); button\.addEventListener\("click", \(\) => \{ chosen = value; updateConfirm\(\); \}\);/);
});

it("link novo: \"Adicionar link\", só depois de Adicionar, com o saldo discreto, nos 4 idiomas", () => {
  // Antes "Liberar importação" com três botões iguais; agora título da operação, Continuar, Seja Premium e um X.
  for (const text of ['"ads.offer.titleLink": "Adicionar link"', '"ads.offer.bodyLink": "Ao continuar, você assiste a um anúncio premiado e este link do Google Drive é adicionado."', '"ads.offer.continue": "Continuar"', '"ads.offer.premium": "Seja Premium"', '"ads.offer.premiumNote": "Sem vídeos obrigatórios"',
    '"ads.offer.titleLink": "Add link"', '"ads.offer.continue": "Continue"', '"ads.offer.premium": "Go Premium"', '"ads.offer.titleLink": "Añadir enlace"', '"ads.offer.premium": "Hazte Premium"']) assert.ok(screens.includes(text), text);
  for (const text of ['"ads.offer.titleLink": "Adicionar link"', '"ads.offer.continue": "Continuar"', '"ads.offer.premium": "Torne-se Premium"']) assert.ok(pt.includes(text), text);
  assert.match(prompts, /detail: limit > 0 \? i18n\.t\("ads\.link\.left", \{ left, limit \}\) : undefined \}\);/);
  // Asked only from the Adicionar button, for a folder not already in the library.
  assert.match(view, /if \(!active\) \{ const granted = await RewardGate\.current\.hold\("link", folderId\);/);
  assert.equal(view.split('RewardGate.current.hold("link"').length - 1, 1);
});
