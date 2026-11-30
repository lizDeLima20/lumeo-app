import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { AudiobookAccess } from "../src/audiobooks/AudiobookAccess";
import type { AudiobookChapter } from "../src/audiobooks/AudiobookLibrary";
import { RewardGate, type GrantStore, type OfflineGrant, type RewardNotice, type RewardPromptChoice, type RewardServer } from "../src/monetization/RewardGate";
import { rewardsHandler, type RewardKeys } from "../supabase/functions/_shared/rewardsService.ts";
import { Clock, FakeAuth, call, database } from "./support/PremiumBackendHarness.ts";

/* The app's RewardGate (and AudiobookAccess) on the real rewards backend (Postgres in memory, both
 * migrations): a "video" here makes Google's signed SSV callback, and `net.online` cuts the connection
 * the way Android reports it (UNAVAILABLE / NETWORK). Offline device imports and the audiobook rule,
 * end to end. */
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const KEY_ID = "3335741209", AD_UNIT = "ca-app-pub-0000000000000000/4648493226";
const keys: RewardKeys = { get: async () => new Map([[KEY_ID, publicKey.export({ type: "spki", format: "pem" }).toString()]]) };
let transactions = 0;
function ssv(ticket: string, userId: string): string {
  const signed = [["ad_network", "5450213213286189855"], ["ad_unit", "4648493226"], ["custom_data", ticket], ["reward_amount", "1"], ["reward_item", "Reward"], ["timestamp", "1763740000000"],
    ["transaction_id", `tx-${++transactions}`], ["user_id", userId]].map(([key, value]) => `${key}=${encodeURIComponent(value!)}`).join("&");
  const signer = createSign("SHA256"); signer.update(signed);
  return `/rewards/ssv?${signed}&signature=${signer.sign(privateKey).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}&key_id=${KEY_ID}`;
}

async function backend() {
  const clock = new Clock(Date.parse("2026-11-23T10:00:00Z")), sql = await database();
  const handler = rewardsHandler({ sql, auth: new FakeAuth(clock), keys, premium: async () => false, adUnit: AD_UNIT, now: clock.now, log: () => undefined });
  return { clock, handler, status: async (uid: string) => (await call(handler, "/rewards/status", { uid })).body };
}
type Backend = Awaited<ReturnType<typeof backend>>;

/** One phone signed in as `uid`: its RewardGate talks to the backend while `net.online`. */
function phone(server: Backend, uid: string, options: { choice?: RewardPromptChoice; account?: string } = {}) {
  const net = { online: true }, log: string[] = [], notices: RewardNotice[] = [];
  let grant: OfflineGrant | null = null; const grants: GrantStore = { load: () => grant, save: value => { grant = value; } };
  const post = async (path: string, body: object = {}) => {
    if (!net.online) throw Object.assign(new Error("NETWORK"), { code: "UNAVAILABLE" });
    const answer = await call(server.handler, `/rewards${path}`, { uid, body });
    if (answer.status >= 400) throw Object.assign(new Error(answer.body.error?.message ?? "ERROR"), { code: answer.body.error?.status });
    return answer.body as never;
  };
  const rewards: RewardServer = {
    status: () => post("/status"), start: kind => post("/start", { kind }), confirm: ticket => post("/confirm", { ticket }), reserve: (kind, id) => post("/reserve", { kind, id }),
    commit: id => post("/commit", { id }), release: id => post("/release", { id }), offlineGrant: () => post("/offline-grant"),
    redeemGrant: (value, id) => post("/offline-redeem", { grant: value, id }), releaseGrant: value => post("/offline-release", { grant: value }),
  };
  // Google's callback arrives for a video watched to the end.
  const videos = { ensureReady: async () => true, show: async (ticket: string, tag: string) => { log.push("video"); await call(server.handler, ssv(ticket, tag), { method: "GET" }); return { earned: true }; } };
  const prompts = { offerVideo: async (kind: string) => { log.push(`offer:${kind}`); return options.choice ?? "watch"; }, limitReached: async () => { log.push("limit"); },
    notice: async (notice: RewardNotice) => { notices.push(notice); }, working: () => () => undefined, openPremium: () => undefined };
  let ids = 0;
  const gate = new RewardGate(true, { premium: false, refresh: async () => ({}) as never }, rewards, videos, prompts, { load: () => [], save: () => undefined },
    () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}${uid.length}`.slice(0, 36), async () => undefined,
    { grants, account: async () => options.account ?? uid, now: server.clock.now });
  /** One device import, as BookImportView does it: hold, import, commit. */
  const importFile = async (): Promise<boolean> => { const hold = await gate.hold("local"); if (!hold) return false; await hold.commit(); return true; };
  return { gate, net, log, notices, importFile, grant: () => grant };
}

it("a vez gratuita é autorizada online e usada sem conexão; confirmada ao voltar; a seguinte pede vídeo e conexão", async () => {
  const server = await backend(), alice = phone(server, "alice");
  assert.equal(await alice.importFile(), true); assert.deepEqual(alice.log, ["offer:local", "video"], "the 1st import needs a video");
  assert.ok(alice.grant()?.grant, "the next (free) one is granted to this phone right away");
  alice.net.online = false; alice.log.length = 0;
  assert.equal(await alice.importFile(), true, "free, offline"); assert.deepEqual(alice.log, [], "no video, no server");
  assert.ok(alice.grant()?.usedBy, "kept until it is reported");
  assert.equal(await alice.importFile(), false, "the one after needs a video, and a video needs a connection");
  assert.deepEqual(alice.notices, ["offline"]); assert.deepEqual(alice.log, []);
  alice.net.online = true; await alice.gate.flush();
  assert.equal(alice.grant(), null, "reported");
  const status = await server.status("alice");
  assert.deepEqual([status.localImports, status.localNextFree], [2, false], "counted once; the next is paid");
  await alice.gate.flush(); assert.equal(alice.grant(), null, "no grant while the next import is the paid one");
});

it("a alternância vale entre aparelhos: com a vez gratuita autorizada num celular, o outro paga a próxima", async () => {
  const server = await backend(), phoneA = phone(server, "alice"), phoneB = phone(server, "alice");
  assert.equal(await phoneA.importFile(), true);
  assert.ok(phoneA.grant()?.grant);
  phoneB.log.length = 0;
  assert.equal(await phoneB.importFile(), true); assert.deepEqual(phoneB.log, ["offer:local", "video"], "the free turn is phone A's");
  await phoneB.gate.prepareOffline(); assert.equal(phoneB.grant(), null, "one grant at a time per account");
  phoneA.net.online = false; assert.equal(await phoneA.importFile(), true, "phone A still has its free one, offline");
  phoneA.net.online = true; await phoneA.gate.flush();
  const status = await server.status("alice");
  assert.deepEqual([status.localImports, status.localNextFree], [3, false], "paid, paid, free: never two free in a row for the account");
});

it("a autorização só vale para a conta que a recebeu, dentro da validade; vencida sem uso, a vez volta para a conta", async () => {
  const server = await backend(), alice = phone(server, "alice");
  await alice.importFile();
  const given = alice.grant()!;
  // Another account signed in on the same phone: the grant is not its own.
  const other = phone(server, "bob", { account: "bob" }); (other.gate as unknown as { grants: GrantStore }).grants.save(given);
  other.net.online = false; assert.equal(await other.importFile(), false); assert.deepEqual(other.notices, ["offline"]);
  // Not used in 3 days: no longer usable offline, and given back on the next start online.
  server.clock.advance(3 * 86_400_000 + 1); alice.net.online = false;
  assert.equal(await alice.importFile(), false); assert.deepEqual(alice.notices, ["offline"]);
  alice.net.online = true; await alice.gate.flush();
  assert.equal(alice.grant(), null); assert.equal((await server.status("alice")).localNextFree, true, "the free turn is the account's again");
});

const chapter = (id: string, folder: string, extra: Partial<AudiobookChapter> = {}): AudiobookChapter =>
  ({ id: `audio:s1:${id}`, sourceId: "s1", fileId: `1File${id.padStart(10, "0")}`, name: `${id}.mp3`, title: id, mimeType: "audio/mpeg", collection: "Curso", folderPath: [], folderIds: [folder], ...extra });
function access(server: Backend, uid: string, options: { choice?: RewardPromptChoice; heard?: Set<string>; visible?: boolean } = {}) {
  const device = phone(server, uid, { choice: options.choice });
  let released: Record<string, string[]> = {}; const screen = { visible: options.visible ?? true };
  const rule = new AudiobookAccess({ account: async () => uid, heardBefore: async ids => ids.some(id => options.heard?.has(id)), visible: () => screen.visible,
    gate: () => device.gate, store: { load: account => released[account] ?? [], save: (account, chapters) => { released = { ...released, [account]: [...chapters] }; } } });
  /** The person (or the player at a transition, `automatic`) starts a chapter: asked if needed, then it plays (or not). */
  const play = async (item: AudiobookChapter, automatic = false): Promise<boolean | "deferred"> => { const release = await rule.open(item, { automatic }); if (!release.allowed) return release.deferred ? "deferred" : false; await release.done(true); return true; };
  return { ...device, play, rule, screen };
}
const folderA = ["a1", "a2", "a3", "a4", "a5"].map(id => chapter(id, "1FolderCursoAaa")), folderB = ["b1", "b2", "b3", "b4"].map(id => chapter(id, "1FolderCursoBbb"));

it("capítulos: 3 grátis; o 4º pede um vídeo que libera os próximos 3; o saldo segue para a próxima pasta", async () => {
  const server = await backend(), alice = access(server, "alice");
  for (const item of folderA.slice(0, 3)) assert.equal(await alice.play(item), true);
  assert.deepEqual(alice.log, [], "the first 3 chapters: no video");
  assert.equal(await alice.play(folderA[3]!), true); assert.deepEqual(alice.log, ["offer:audio", "video"], "the 4th asks once");
  alice.log.length = 0;
  // 2 of the 3 released are left: they carry on into the next folder.
  assert.equal(await alice.play(folderA[4]!), true);
  assert.equal(await alice.play(folderB[0]!), true); assert.deepEqual(alice.log, [], "the balance went on into folder B");
  assert.equal(await alice.play(folderB[1]!), true); assert.deepEqual(alice.log, ["offer:audio", "video"], "then the next video");
  const status = await server.status("alice");
  assert.deepEqual([status.audioChaptersUnlocked, status.audioCredits], [7, 2], "a1-a5, b1, b2; 2 releases left");
});

it("capítulos: voltar, repetir e outro aparelho nunca cobram de novo; capítulos já ouvidos antes da regra e MP3 do aparelho nunca pedem", async () => {
  const server = await backend(), alice = access(server, "alice", { heard: new Set([folderB[3]!.id]) });
  for (const item of folderA.slice(0, 4)) await alice.play(item);
  alice.log.length = 0;
  for (const item of [folderA[0]!, folderA[2]!, folderA[0]!, folderA[3]!]) assert.equal(await alice.play(item), true);
  assert.equal(await alice.play(folderB[3]!), true, "heard before the rule");
  assert.equal(await alice.play(chapter("phone", "", { localUri: "content://mp3/1" })), true, "a file from the phone");
  assert.deepEqual(alice.log, []);
  const unlocked = (await server.status("alice")).audioChaptersUnlocked;
  server.clock.advance(120 * 86_400_000);
  const other = access(server, "alice");
  assert.equal(await other.play(folderA[1]!), true); assert.deepEqual(other.log, [], "another phone: the server remembers");
  assert.equal((await server.status("alice")).audioChaptersUnlocked, unlocked);
});

it("capítulos: quantos tocam em sequência sem perguntar, e o avanço automático libera sem perguntar dentro do saldo", async () => {
  const server = await backend(), alice = access(server, "alice");
  assert.equal(await alice.rule.playable(folderA, 0), 3, "from the 1st: the 3 free ones in a row");
  for (const item of folderA.slice(0, 3)) await alice.play(item);
  assert.equal(await alice.rule.playable(folderA, 2), 1, "the 4th needs a video: the player stops at that transition");
  await alice.play(folderA[3]!);
  assert.equal(await alice.rule.playable(folderA, 3), 2, "4 (released) and 5 (from the balance)");
  alice.log.length = 0;
  assert.equal(await alice.rule.claim(folderA[4]!), true); assert.deepEqual(alice.log, [], "reached by itself within the balance: nothing asked");
  assert.equal(await alice.rule.claim(folderA[4]!), true, "claiming it again changes nothing");
  assert.equal((await server.status("alice")).audioCredits, 1);
});

it("capítulos: no avanço automático com a tela bloqueada ou o app em segundo plano, nada é perguntado nem exibido", async () => {
  const server = await backend(), alice = access(server, "alice", { visible: false });
  for (const item of folderA.slice(0, 3)) await alice.play(item);
  assert.equal(await alice.play(folderA[3]!, true), "deferred"); assert.deepEqual(alice.log, [], "no prompt, no video");
  alice.screen.visible = true;
  assert.equal(await alice.play(folderA[3]!, true), true); assert.deepEqual(alice.log, ["offer:audio", "video"], "asked once the app is on screen");
});

it("capítulos: recusar não toca nem conta; Premium (ou build sem vídeos) não tem limite", async () => {
  const server = await backend(), alice = access(server, "alice", { choice: "later" });
  for (const item of folderA.slice(0, 3)) await alice.play(item);
  assert.equal(await alice.play(folderA[3]!), false, "declined: it does not play");
  assert.equal((await server.status("alice")).audioChaptersUnlocked, 3);
  const free = new AudiobookAccess({ account: async () => "carol", heardBefore: async () => false, gate: () => new RewardGate(false, null, null, null, null), store: { load: () => [], save: () => undefined } });
  assert.equal(await free.playable([...folderA, ...folderB], 0), 9);
  assert.equal((await free.open(folderA[4]!)).allowed, true);
});

