import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { PreviewRewardServer, type PreviewStore } from "../src/monetization/PreviewRewardServer";
import { RewardGate, type RewardNotice, type RewardPromptChoice, type RewardPrompts } from "../src/monetization/RewardGate";

/* Files imported from the device, free plan: no limit, alternating (1st with a video, 2nd free,
 * 3rd with a video...), one at a time; downloads from the person's own Drive folders: 1 video = 2.
 * Played with the device-side preview (same rules as supabase/functions/rewards). */
function world(options: { choices?: RewardPromptChoice[]; earned?: boolean; premium?: boolean; store?: PreviewStore } = {}) {
  let saved: string | null = null;
  const store = options.store ?? { load: () => saved, save: (value: string) => { saved = value; } };
  const server = new PreviewRewardServer(store, () => Date.parse("2026-11-21T15:00:00Z"));
  const log: string[] = [], choices = [...(options.choices ?? [])];
  const prompts: RewardPrompts = {
    offerVideo: async kind => { log.push(`offer:${kind}`); return choices.shift() ?? "watch"; },
    limitReached: async () => { log.push("limit"); }, notice: async (notice: RewardNotice) => { log.push(`notice:${notice}`); },
    working: () => () => undefined, openPremium: () => log.push("premium"),
  };
  const videos = { ensureReady: async () => true, show: async (ticket: string) => { log.push("video"); const earned = options.earned ?? true; if (earned) server.markEarned(ticket); return { earned }; } };
  const gate = new RewardGate(true, { premium: options.premium ?? false, refresh: async () => ({}) as never }, server, videos, prompts, { load: () => [], save: () => undefined }, () => crypto.randomUUID(), async () => undefined);
  const importFile = async (works = true) => { const turn = await gate.hold("local"); if (!turn) return "refused"; if (works) { await turn.commit(); return "imported"; } await turn.release(); return "failed"; };
  return { gate, server, log, importFile, store };
}

it("arquivos do aparelho: 1º com vídeo, 2º grátis, 3º com vídeo, 4º grátis... sem limite", async () => {
  const { importFile, log, server } = world();
  const turns: string[] = [];
  for (let n = 1; n <= 8; n++) { log.length = 0; assert.equal(await importFile(), "imported"); turns.push(log.includes("video") ? "vídeo" : "grátis"); }
  assert.deepEqual(turns, ["vídeo", "grátis", "vídeo", "grátis", "vídeo", "grátis", "vídeo", "grátis"]);
  assert.deepEqual(await server.status().then(s => [s.localImports, s.linksUsed]), [8, 0], "no monthly limit, no link quota");
});

it("cancelar no convite não importa nem conta; vídeo concluído com importação que falha guarda a liberação", async () => {
  const { importFile, log, server } = world({ choices: ["later"] });
  assert.equal(await importFile(), "refused");
  assert.deepEqual(log, ["offer:local"]);
  log.length = 0;
  assert.equal(await importFile(false), "failed");
  assert.deepEqual(log, ["offer:local", "video"]);
  assert.deepEqual(await server.status().then(s => [s.localCredits, s.localImports]), [1, 0]);
  log.length = 0;
  assert.equal(await importFile(), "imported");
  assert.deepEqual(log, [], "the retry uses the video already watched");
});

it("a sequência é da conta e sobrevive a fechar e abrir o app; uma importação por vez", async () => {
  let saved: string | null = null;
  const store: PreviewStore = { load: () => saved, save: value => { saved = value; } };
  await world({ store }).importFile();
  const reopened = world({ store });
  assert.equal(await reopened.importFile(), "imported");
  assert.deepEqual(reopened.log, [], "the 2nd is free, even after reopening");
  // Several files at once: while one import is under way the next one waits its turn.
  const busy = world({ store });
  const first = await busy.gate.hold("local");
  assert.equal(await busy.gate.hold("local"), null);
  assert.ok(busy.log.includes("notice:busy"));
  await first?.release();
});

it("Premium importa e baixa sem vídeo", async () => {
  const { importFile, gate, log } = world({ premium: true });
  for (let n = 0; n < 3; n++) assert.equal(await importFile(), "imported");
  for (let n = 0; n < 3; n++) await (await gate.hold("download"))?.commit();
  assert.deepEqual(log, []);
});

it("downloads das pastas pessoais: 1 vídeo libera 2 (livros, HQs, mangás) e o saldo aparece", async () => {
  const { gate, log } = world();
  const first = await gate.hold("download"); await first?.commit();
  assert.deepEqual(log, ["offer:download", "video"]);
  assert.equal(first?.status?.downloadCredits, 1, "one more released");
  log.length = 0;
  await (await gate.hold("download"))?.commit();
  assert.deepEqual(log, []);
  await (await gate.hold("download"))?.commit();
  assert.deepEqual(log, ["offer:download", "video"], "the 3rd asks again");
});

it("a tela de importação pede a vez antes de salvar e conta só o que entrou; o convite diz o pedido", () => {
  const view = readFileSync("src/views/BookImportView.ts", "utf8");
  assert.match(view, /const turn = await RewardGate\.current\.hold\("local"\); if \(!turn\) \{ fields\.progress\.textContent = ""; return; \}/);
  assert.match(view, /\} catch \(failed\) \{ await turn\.release\(\); throw failed; \}\n      await turn\.commit\(\); this\.onSaved\(saved\);/);
  // Audio from the phone: the turn is asked before the picker, counted only if something came in.
  assert.match(view, /if \(result\.imported\.length\) await turn\.commit\(\); else await turn\.release\(\);/);
  // OneDrive is not a device file: unchanged.
  assert.match(view, /if \(this\.remotePreview && this\.oneDrive\) \{/);
  const prompts = readFileSync("src/views/RewardPrompts.ts", "utf8");
  // Arquivo do aparelho: só Continuar (o anúncio) ou o X, como antes só assistir ou cancelar - sem Premium.
  assert.match(prompts, /if \(kind === "local"\) return this\.panel<RewardPromptChoice>\(\{ title: i18n\.t\("ads\.offer\.titleLocal"\), body: i18n\.t\("ads\.offer\.bodyLocal"\), primary: go, dismissed: "later" \}\);/);
  const screens = readFileSync("src/i18n/locales/screens.ts", "utf8");
  assert.ok(screens.includes('"ads.offer.bodyLocal": "Ao continuar, você assiste a um anúncio premiado e este arquivo é importado."'));
  const drive = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
  assert.match(drive, /entry\.contentType === "audiobook" \? Promise\.resolve\(NO_HOLD\) : RewardGate\.current\.hold\("download"\)/);
  assert.match(drive, /tr\("ads\.downloadsLeft", \{ count: released \}\)/);
});
