import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { PreviewRewardServer, type PreviewStore } from "../src/monetization/PreviewRewardServer";
import { RewardGate, type AdCreditStatus, type RewardNotice, type RewardPromptChoice, type RewardPrompts } from "../src/monetization/RewardGate";

/* Importing a Google Drive link on the free plan: one video the person chooses to watch per new link,
 * 10 links per 30 days, a link never charged twice. Played with the device-side preview rules (the same
 * rules as supabase/functions/rewards, tested in RewardsBackend.test.ts). */
function world(options: { choice?: RewardPromptChoice; earned?: boolean; ready?: boolean; premium?: boolean } = {}) {
  let saved: string | null = null, now = Date.parse("2026-11-21T15:00:00Z");
  const store: PreviewStore = { load: () => saved, save: value => { saved = value; } };
  const server = new PreviewRewardServer(store, () => now);
  const log: string[] = [], offers: AdCreditStatus[] = [];
  const prompts: RewardPrompts = {
    offerVideo: async (_kind, status) => { offers.push(status); log.push("offer"); return options.choice ?? "watch"; },
    limitReached: async () => { log.push("limit"); }, notice: async (notice: RewardNotice) => { log.push(`notice:${notice}`); },
    working: () => () => undefined, openPremium: () => log.push("premium"),
  };
  const videos = { ensureReady: async () => options.ready ?? true, show: async (ticket: string) => { log.push("video"); const earned = options.earned ?? true; if (earned) server.markEarned(ticket); return { earned }; } };
  const gate = new RewardGate(true, { premium: options.premium ?? false, refresh: async () => ({}) as never }, server, videos, prompts, { load: () => [], save: () => undefined }, () => crypto.randomUUID(), async () => undefined);
  const importLink = async (folder: string, works = true) => { const hold = await gate.hold("link", folder); if (!hold) return false; if (works) await hold.commit(); else await hold.release(); return works; };
  return { gate, server, log, offers, importLink, setNow: (value: number) => { now = value; } };
}

it("um link novo: pergunta antes, mostra o vídeo de teste e importa; o saldo aparece no convite", async () => {
  const { importLink, log, offers, server } = world();
  assert.equal(await importLink("1AbCdEfGhIjKlMnOp001"), true);
  assert.deepEqual(log, ["offer", "video"]);
  assert.deepEqual([offers[0]?.linksLeft, offers[0]?.linkLimit], [10, 10]);
  assert.deepEqual(await server.status().then(s => [s.linksUsed, s.linksLeft]), [1, 9]);
});

it("cancelar no convite, fechar o vídeo antes do fim ou o vídeo não carregar: nada é importado nem cobrado, e dá para tentar de novo", async () => {
  for (const [label, options, expected] of [["recusou", { choice: "later" as const }, ["offer"]], ["fechou antes do fim", { earned: false }, ["offer", "video", "notice:notCompleted"]], ["vídeo não carregou", { ready: false }, ["offer", "notice:unavailable"]]] as const) {
    const { importLink, log, server } = world(options);
    assert.equal(await importLink("1AbCdEfGhIjKlMnOp001"), false, label);
    assert.deepEqual(log, expected, label);
    assert.deepEqual(await server.status().then(s => [s.linksUsed, s.linkCredits]), [0, 0], label);
  }
});

it("o mesmo link de novo não pede outro vídeo; importação que falha devolve o crédito", async () => {
  const { importLink, log, server } = world();
  await importLink("1AbCdEfGhIjKlMnOp001");
  log.length = 0;
  assert.equal(await importLink("1AbCdEfGhIjKlMnOp001"), true);
  assert.deepEqual(log, [], "already imported: no prompt, no video");
  assert.equal(await importLink("1AbCdEfGhIjKlMnOp002", false), false);
  assert.deepEqual(await server.status().then(s => [s.linksUsed, s.linkCredits]), [1, 1], "the failed one left the quota; its video still counts");
  log.length = 0;
  assert.equal(await importLink("1AbCdEfGhIjKlMnOp002"), true);
  assert.deepEqual(log, [], "the retry uses the credit already earned");
});

it("10 links em 30 dias; o 11º mostra o limite (com a data de renovação) e o Premium; 30 dias depois recomeça; Premium não vê nada disso", async () => {
  const { importLink, log, setNow, server } = world();
  const first = Date.parse("2026-11-21T15:00:00Z");
  for (let n = 1; n <= 10; n++) assert.equal(await importLink(`1AbCdEfGhIjKlMnOp0${String(n).padStart(2, "0")}`), true);
  log.length = 0;
  assert.equal(await importLink("1AbCdEfGhIjKlMnOp011"), false);
  assert.deepEqual(log, ["limit"], "the 11th is refused at once: no video is even offered");
  assert.equal((await server.status()).linksRenewAt, new Date(first + 30 * 86_400_000).toISOString());
  setNow(first + 30 * 86_400_000 + 1);
  assert.equal((await server.status()).linksLeft, 10);
  assert.equal(await importLink("1AbCdEfGhIjKlMnOp011"), true);
  const premium = world({ premium: true });
  for (let n = 1; n <= 12; n++) assert.equal(await premium.importLink(`1AbCdEfGhIjKlMnOp0${String(n).padStart(2, "0")}`), true);
  assert.deepEqual(premium.log, []);
});

it("a tela de links pede o vídeo na confirmação da importação, com a pasta do Drive como chave", () => {
  const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
  assert.match(view, /if \(!active\) \{ const granted = await RewardGate\.current\.hold\("link", folderId\);[^\n]*if \(!granted\) \{ updateConfirm\(\); return; \} hold = granted; \}/);
  assert.match(readFileSync("src/monetization/RewardGate.ts", "utf8"), /const id = kind === "link" && key \? `link:\$\{key\}` : kind === "audio" && key \? `audio:\$\{key\}` : kind === "local" \? `local:\$\{this\.newId\(\)\}` : this\.newId\(\);/);
  // The preview is a test APK's only: never decided by the app itself.
  assert.match(readFileSync("src/monetization/AdsController.ts", "utf8"), /this\.rewardsPreview = this\.rewardsRequired && prepared\.rewardsPreview === true;/);
});

it("uma cota única para todo link (livros, HQs, mangás, audiolivros); trocar o tipo depois não cobra de novo", async () => {
  const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
  assert.match(view, /if \(!active\) \{ const granted = await RewardGate\.current\.hold\("link", folderId\);/);
  assert.doesNotMatch(view, /chosen !== "audiobook"\) \{ const granted/, "no format is outside the quota");
  assert.match(view, /next = types\[\(types\.indexOf\(current\) \+ 1\) % types\.length\]!, updated = await this\.sources\.updateContentType\(source\.id, next\); if \(!updated\) return;/);
  // An audio folder pays like any other, once.
  const { gate, log, server } = world();
  const charge = await gate.hold("link", "1AbCdEfGhIjKlMnOp050"); await charge?.commit();
  assert.deepEqual(log, ["offer", "video"]);
  log.length = 0;
  const again = await gate.hold("link", "1AbCdEfGhIjKlMnOp050"); await again?.commit();
  assert.deepEqual(log, [], "the same folder is never charged twice");
  assert.equal((await server.status()).linksUsed, 1);
});

it("os textos da cota somam livros, HQs, mangás e áudio nos últimos 30 dias, com a data de renovação, nos 4 idiomas", () => {
  const screens = readFileSync("src/i18n/locales/screens.ts", "utf8"), pt = readFileSync("src/i18n/locales/pt-PT.ts", "utf8");
  // The limit message says what the quota counts; the video prompt shows only the balance, small, under its message.
  for (const text of ["dos últimos 30 dias, somando livros, HQs, mangás e áudio.", "of the last 30 days, counting books, comics, manga and audio.", "de los últimos 30 días, sumando libros, cómics, mangas y audio."]) assert.equal(screens.split(text).length - 1, 1, text);
  for (const text of ["Restam {left} de {limit} links nos últimos 30 dias.", "{left} of {limit} links left in the last 30 days.", "Quedan {left} de {limit} enlaces en los últimos 30 días."]) assert.ok(screens.includes(text), text);
  for (const text of ["Sua cota renova em {date}.", "Your quota renews on {date}.", "Tu cuota se renueva el {date}."]) assert.ok(screens.includes(text), text);
  assert.ok(pt.includes("dos últimos 30 dias, somando livros, BD, mangá e áudio.") && pt.includes("Restam {left} de {limit} links nos últimos 30 dias.") && pt.includes("A sua quota renova a {date}."));
  assert.doesNotMatch(screens + pt, /deste mês|this month's link|de este mes/);
  assert.match(readFileSync("src/views/RewardPrompts.ts", "utf8"), /new Intl\.DateTimeFormat\(i18n\.getLocale\(\), \{ day: "numeric", month: "long" \}\)\.format\(renews\)/);
});

it("pasta trazida de volta da lixeira, que nunca foi paga, pede vídeo; só a pasta ativa na biblioteca passa direto", () => {
  const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
  // The trash no longer makes a link free: only the account's record of charged links does.
  assert.doesNotMatch(view, /sources\.removed\(\)\.catch\(\(\) => \[\]\)\)\.some\(value => value\.source\.folderId === folderId\)/);
  assert.match(view, /const active = \(await this\.sources\.all\(\)\)\.some\(value => value\.folderId === folderId\);/);
  assert.match(view, /NativeNetworkDiagnostics\.log\("REWARD_LINK_GATE"/);
});
