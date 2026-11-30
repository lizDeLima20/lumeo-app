import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { NO_HOLD, RewardGate, type AdCreditStatus, type RewardKind, type RewardNotice } from "../src/monetization/RewardGate";

/*
 * The rewarded video before adding a Google Drive link or downloading, end to end on the device's side:
 * the operation is released only after a completed video the server credited; every other ending
 * (closed early, no video, no network, slow load, another video running) says so and releases nothing,
 * and the same operation can simply be tried again. Premium goes straight through.
 */
function world(script: Array<{ earned?: boolean; error?: string }>, options: { premium?: boolean; ready?: boolean } = {}) {
  const log: string[] = [], notices: RewardNotice[] = []; let credits = 0, shows = 0;
  const server = {
    status: async (): Promise<AdCreditStatus> => ({ premium: false }),
    start: async (kind: RewardKind) => { log.push(`start:${kind}`); return { premium: false, ticket: `t${shows + 1}`, userTag: "tag" }; },
    confirm: async () => { credits += 2; log.push("credited"); return { credited: true }; },
    reserve: async (kind: RewardKind): Promise<AdCreditStatus> => {
      log.push(`reserve:${kind}`);
      if (options.premium) return { premium: true };
      if (credits < 1) return { premium: false, ok: false, reason: "NO_CREDIT" };
      credits--; return { premium: false, ok: true };
    },
    commit: async (id: string) => { log.push(`commit:${id}`); }, release: async (id: string) => { log.push(`release:${id}`); },
  };
  const videos = {
    ensureReady: async () => options.ready ?? true,
    show: async () => { const step = script[shows++] ?? { earned: true }; log.push(`video:${step.error ?? (step.earned ? "earned" : "closed")}`); if (step.error) throw Object.assign(new Error(step.error), { code: step.error }); return { earned: step.earned ?? true }; },
  };
  const prompts = { offerVideo: async () => { log.push("offer"); return "watch" as const; }, limitReached: async () => { log.push("limit"); }, notice: async (notice: RewardNotice) => { notices.push(notice); }, working: () => () => { log.push("loading-closed"); }, openPremium: () => undefined };
  const gate = new RewardGate(true, { premium: options.premium ?? false, refresh: async () => ({}) as never }, server, videos, prompts, { load: () => [], save: () => undefined }, () => "id", async () => undefined);
  return { gate, log, notices };
}

it("conta gratuita adicionando um link: o vídeo aparece primeiro, e o link só é liberado depois de concluído e creditado", async () => {
  const { gate, log } = world([{ earned: true }]);
  const hold = await gate.hold("link", "FOLDER");
  assert.ok(hold && hold !== NO_HOLD, "liberado");
  assert.deepEqual(log.slice(0, 5), ["reserve:link", "offer", "start:link", "video:earned", "credited"], "nada é liberado antes do vídeo");
  assert.equal(log.at(-1), "reserve:link", "a operação é liberada só pela nova reserva, depois do crédito");
});

it("conta gratuita baixando: o download só começa depois do vídeo concluído", async () => {
  const { gate, log } = world([{ earned: true }]);
  const hold = await gate.hold("download");
  assert.ok(hold && hold !== NO_HOLD);
  assert.ok(log.indexOf("video:earned") < log.lastIndexOf("reserve:download"));
});

it("vídeo fechado antes do fim: nada liberado, aviso claro; tentar de novo funciona", async () => {
  const { gate, log, notices } = world([{ earned: false }, { earned: true }]);
  assert.equal(await gate.hold("link", "FOLDER"), null);
  assert.deepEqual(notices, ["notCompleted"]);
  assert.ok(log.includes("loading-closed"), "a mensagem de carregamento fecha, o app não trava");
  const again = await gate.hold("link", "FOLDER");
  assert.ok(again && again !== NO_HOLD, "a mesma operação, repetida, funciona");
});

it("sem internet, demora para carregar, sem anúncio, outro vídeo em andamento: cada um com seu aviso, nada liberado", async () => {
  for (const [code, notice] of [["REWARDED_OFFLINE", "offline"], ["REWARDED_TIMEOUT", "unavailable"], ["REWARDED_NO_FILL", "unavailable"], ["REWARDED_SHOW_FAILED", "unavailable"], ["REWARDED_BUSY", "busy"]] as const) {
    const { gate, notices, log } = world([{ error: code }]);
    assert.equal(await gate.hold("download"), null, code);
    assert.deepEqual(notices, [notice], code);
    assert.ok(log.includes("loading-closed"), `${code}: a mensagem de carregamento fecha`);
  }
});

it("SDK de anúncios não pronto (sem consentimento, sem SDK): aviso, nada liberado e nenhum vídeo pedido", async () => {
  const { gate, notices, log } = world([], { ready: false });
  assert.equal(await gate.hold("link", "FOLDER"), null);
  assert.deepEqual(notices, ["unavailable"]);
  assert.ok(!log.some(line => line.startsWith("video:")));
});

it("Premium: acesso direto, sem vídeo", async () => {
  const { gate, log } = world([], { premium: true });
  assert.equal(await gate.hold("link", "FOLDER"), NO_HOLD);
  assert.equal(await new RewardGate(true, { premium: true, refresh: async () => ({}) as never }, null, null, null).hold("download"), NO_HOLD);
  assert.ok(!log.includes("offer"));
});

it("nativo: o carregamento do vídeo tem prazo (20 s), termina uma vez só, ignora respostas atrasadas e encerra se o app fechar", () => {
  const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoAdsPlugin.java", "utf8");
  assert.match(plugin, /static final long REWARDED_LOAD_TIMEOUT_MS = 20_000;/);
  assert.match(plugin, /if \(attempt == rewardAttempt && rewardCall != null && !rewardShowing\) \{ Log\.w\(TAG, "ads\.rewarded load timeout"\); finishReward\(false, "REWARDED_TIMEOUT"\); \}/);
  assert.match(plugin, /if \(attempt != rewardAttempt \|\| rewardCall == null\) \{ Log\.i\(TAG, "ads\.rewarded loaded late, dropped"\); return; \}/);
  assert.match(plugin, /error\.getCode\(\) == AdRequest\.ERROR_CODE_NETWORK_ERROR \? "REWARDED_OFFLINE" : "REWARDED_NO_FILL"/);
  assert.match(plugin, /if \(rewardCall != null\) finishReward\(false, "REWARDED_SHOW_FAILED"\);/);
  // The video is always the person's choice: loaded only when asked for, never preloaded or shown on its own.
  assert.equal((plugin.match(/RewardedAd\.load\(/g) ?? []).length, 1);
  assert.match(plugin, /public void showRewarded\(PluginCall call\)/);
});

it("o link do Drive passa pelo vídeo antes de ser salvo; o download de livros e HQs também", () => {
  const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
  assert.match(view, /if \(!active\) \{ const granted = await RewardGate\.current\.hold\("link", folderId\);[\s\S]*?if \(!granted\) \{ updateConfirm\(\); return; \} hold = granted; \}\s*const result = await this\.sources\.saveLink\(/);
  assert.match(view, /RewardGate\.current\.hold\("download"\)/);
});
