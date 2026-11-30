import assert from "node:assert/strict";
import { it } from "node:test";
import { NO_HOLD, RewardGate, type AdCreditStatus, type RewardKind, type RewardNotice, type RewardPromptChoice } from "../src/monetization/RewardGate";
import { ReaderAdSlot, setReaderAdHost } from "../src/monetization/ReaderAdSlot";

/** The server's rules as the app sees them, kept simple: the real ones are tested in functions/. */
function world(options: { credits?: number; limit?: boolean; premium?: boolean; choice?: RewardPromptChoice; earned?: boolean; credited?: boolean; ready?: boolean; failReserve?: boolean; failShow?: string } = {}) {
  const log: string[] = [], notices: RewardNotice[] = []; let credits = options.credits ?? 0; const stored: string[][] = [[]];
  const server = {
    status: async (): Promise<AdCreditStatus> => ({ premium: false }),
    start: async (kind: RewardKind) => { log.push(`start:${kind}`); return { premium: false, ticket: "t", userTag: "tag" }; },
    confirm: async () => { log.push("confirm"); const credited = options.credited ?? true; if (credited) credits += 5; return { credited }; },
    reserve: async (kind: RewardKind, id: string): Promise<AdCreditStatus> => {
      log.push(`reserve:${kind}`);
      if (options.failReserve) throw new Error("offline");
      if (options.premium) return { premium: true };
      if (options.limit) return { premium: false, ok: false, reason: "LIMIT", linkLimit: 6 };
      if (credits < 1) return { premium: false, ok: false, reason: "NO_CREDIT" };
      credits--; return { premium: false, ok: true, downloadCredits: credits, id } as AdCreditStatus;
    },
    commit: async (id: string) => { log.push(`commit:${id}`); }, release: async (id: string) => { log.push(`release:${id}`); credits++; },
  };
  const videos = { ensureReady: async () => options.ready ?? true, show: async (ticket: string, tag: string) => { log.push(`video:${ticket}:${tag}`); if (options.failShow) throw Object.assign(new Error(options.failShow), { code: options.failShow }); return { earned: options.earned ?? true }; } };
  const prompts = { offerVideo: async () => { log.push("offer"); return options.choice ?? "watch"; }, limitReached: async () => { log.push("limit"); }, notice: async (notice: RewardNotice) => { notices.push(notice); }, working: () => () => undefined, openPremium: () => { log.push("premium-screen"); } };
  const gate = new RewardGate(true, { premium: false, refresh: async () => ({}) as never }, server, videos, prompts, { load: () => stored[0]!, save: ids => { stored[0] = [...ids]; } }, () => "id-1", async () => undefined);
  return { gate, log, notices, stored, credits: () => credits };
}

it("build sem anúncios não bloqueia nada", async () => {
  assert.equal(await new RewardGate(false, null, null, null, null).hold("download"), NO_HOLD);
  assert.equal(await RewardGate.current.hold("link"), NO_HOLD, "padrão, antes de o app configurar");
});

it("Premium não passa por vídeo nem crédito", async () => {
  const premium = new RewardGate(true, { premium: true, refresh: async () => ({}) as never }, null, null, null);
  assert.equal(await premium.hold("download"), NO_HOLD);
  const fromServer = world({ premium: true });
  assert.equal(await fromServer.gate.hold("download"), NO_HOLD, "o servidor também pode dizer que é Premium");
  assert.equal(fromServer.log.includes("offer"), false);
});

it("com crédito, baixa sem vídeo; o crédito só é gasto ao terminar", async () => {
  const { gate, log } = world({ credits: 3 });
  const hold = await gate.hold("download");
  assert.ok(hold); assert.equal(log.includes("offer"), false);
  await hold.commit(); assert.ok(log.includes("commit:id-1"));
});

it("sem crédito, oferece o vídeo; só assiste quem escolhe; depois reserva", async () => {
  const { gate, log } = world();
  assert.ok(await gate.hold("download"));
  assert.deepEqual(log, ["reserve:download", "offer", "start:download", "video:t:tag", "confirm", "reserve:download"]);
});

it("recusar o vídeo não inicia nada; escolher Premium abre a tela", async () => {
  const later = world({ choice: "later" });
  assert.equal(await later.gate.hold("download"), null); assert.equal(later.log.some(entry => entry.startsWith("video")), false);
  const premium = world({ choice: "premium" });
  assert.equal(await premium.gate.hold("link"), null); assert.ok(premium.log.includes("premium-screen"));
});

it("vídeo interrompido não libera nada, e nem chega a perguntar ao servidor", async () => {
  const { gate, notices, log } = world({ earned: false });
  assert.equal(await gate.hold("download"), null);
  assert.deepEqual(notices, ["notCompleted"]); assert.equal(log.includes("confirm"), false);
});

it("o SDK dizer que terminou não basta: sem a confirmação do servidor, nada é liberado", async () => {
  const { gate, notices, log } = world({ credited: false });
  assert.equal(await gate.hold("download"), null);
  assert.deepEqual(notices, ["pending"]); assert.equal(log.filter(entry => entry === "reserve:download").length, 1);
});

it("limite de links: oferece Premium ou upload local, sem vídeo", async () => {
  const { gate, log } = world({ limit: true });
  assert.equal(await gate.hold("link"), null);
  assert.ok(log.includes("limit")); assert.equal(log.includes("offer"), false);
});

it("sem vídeo disponível ou sem consentimento, explica e não libera", async () => {
  const noFill = world({ failShow: "REWARDED_NO_FILL" });
  assert.equal(await noFill.gate.hold("download"), null); assert.deepEqual(noFill.notices, ["unavailable"]);
  const noConsent = world({ ready: false });
  assert.equal(await noConsent.gate.hold("download"), null); assert.deepEqual(noConsent.notices, ["unavailable"]);
  assert.equal(noConsent.log.some(entry => entry.startsWith("start")), false, "nem cria bilhete");
});

it("servidor fora do ar: bloqueia com aviso, sem liberar de graça", async () => {
  const { gate, notices } = world({ failReserve: true });
  assert.equal(await gate.hold("download"), null); assert.deepEqual(notices, ["serverFailed"]);
});

it("download que falha devolve o crédito", async () => {
  const state = world({ credits: 1 });
  const hold = await state.gate.hold("download");
  assert.equal(state.credits(), 0); await hold!.release(); assert.equal(state.credits(), 1);
  await state.gate.flush(); assert.equal(state.log.includes("commit:id-1"), false, "o que falhou nunca é confirmado depois");
});

it("reiniciar logo depois de terminar não dá download de graça: a confirmação fica guardada", async () => {
  const state = world({ credits: 1 });
  const hold = await state.gate.hold("download");
  // The commit is on its way when the app closes: nothing confirmed it yet.
  state.stored[0] = ["id-1"]; void hold;
  await state.gate.flush();
  assert.ok(state.log.includes("commit:id-1")); assert.deepEqual(state.stored[0], []);
});

function slot(height = 50) {
  const events: string[] = [], frames: Array<() => void> = [];
  setReaderAdHost({ height: () => height, inset: () => 0, show: () => events.push("show"), hide: () => events.push("hide") });
  const instance = new ReaderAdSlot(10, visible => events.push(visible ? "class-on" : "class-off"), run => { frames.push(run); return frames.length; }, () => undefined);
  return { instance, events, flush: () => frames.splice(0).forEach(run => run()) };
}

it("livros: no máximo a cada 10 páginas, e some ao virar a página", () => {
  const { instance, events, flush } = slot();
  instance.controlsChanged(false);
  for (let page = 1; page <= 10; page++) { instance.pageShown(page, () => 200); flush(); }
  assert.deepEqual(events, [], "ainda só 9 viradas");
  instance.pageShown(11, () => 200); flush();
  assert.deepEqual(events, ["class-on", "show"]);
  instance.pageShown(12, () => 200); flush();
  assert.deepEqual(events, ["class-on", "show", "class-off", "hide"], "virou: sumiu, e a contagem recomeça");
});

it("nunca aparece sem espaço livre: tenta de novo numa página seguinte", () => {
  const { instance, events, flush } = slot();
  instance.controlsChanged(false);
  for (let page = 1; page <= 11; page++) { instance.pageShown(page, () => 49); flush(); }
  assert.deepEqual(events, []);
  instance.pageShown(12, () => 54); flush();
  assert.deepEqual(events, ["class-on", "show"]);
});

it("não aparece com os controles do leitor abertos, nem sem banner disponível; e sai ao tocar", () => {
  const open = slot();
  open.instance.controlsChanged(true);
  for (let page = 1; page <= 12; page++) { open.instance.pageShown(page, () => 200); open.flush(); }
  assert.deepEqual(open.events, []);
  open.instance.controlsChanged(false); open.flush();
  assert.deepEqual(open.events, ["class-on", "show"]);
  open.instance.clear(); assert.deepEqual(open.events, ["class-on", "show", "class-off", "hide"]);
  const premium = slot(0);
  premium.instance.controlsChanged(false);
  for (let page = 1; page <= 12; page++) { premium.instance.pageShown(page, () => 200); premium.flush(); }
  assert.deepEqual(premium.events, [], "Premium: altura 0");
});
