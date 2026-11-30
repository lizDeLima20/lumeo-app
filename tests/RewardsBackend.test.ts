import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, afterEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { accountTag } from "../supabase/functions/_shared/entitlement.ts";
import { LINK_QUOTA_WINDOW_MS, LOCAL_HOLD_MS, MONTHLY_LINK_LIMIT, STARTS_PER_HOUR, rewardsHandler, verifyRewardCallback, type RewardKeys } from "../supabase/functions/_shared/rewardsService.ts";
import type { Sql } from "../supabase/functions/_shared/sql.ts";
import { AUDIO_OFFLINE_MIGRATION, Clock, FakeAuth, MIGRATION, REWARDS_MIGRATION, call } from "./support/PremiumBackendHarness.ts";

/* The rewarded videos' backend (supabase/functions/rewards) on a real Postgres (PGlite, in memory)
 * with both real migrations, simulated Firebase sign-ins and Google's SSV callbacks signed here with
 * a key made for the test, exactly as AdMob signs them. Nothing leaves the machine. */
const open: PGlite[] = [];
let migrated: Promise<PGlite> | null = null;
after(async () => { for (const db of open.splice(0)) await db.close().catch(() => undefined); });
// Each test's copy is a whole Postgres in WebAssembly: closed when that test ends (all 33 kept open
// reached 9.6 GB and, with the editor running, exhausted the machine's memory). The template stays.
const perTest: PGlite[] = [];
afterEach(async () => { for (const db of perTest.splice(0)) await db.close().catch(() => undefined); });
async function database(): Promise<{ sql: Sql; db: PGlite }> {
  migrated ??= PGlite.create().then(async db => { open.push(db); await db.exec(readFileSync(MIGRATION, "utf8")); await db.exec(readFileSync(REWARDS_MIGRATION, "utf8")); await db.exec(readFileSync(AUDIO_OFFLINE_MIGRATION, "utf8")); return db; });
  const db = await (await migrated).clone(); perTest.push(db);
  const wrap = (runner: { query: PGlite["query"] }): Sql => ({
    query: async <T>(text: string, params: readonly unknown[] = []) => (await runner.query<T>(text, params as unknown[])).rows,
    transaction: work => db.transaction(tx => work(wrap(tx))),
  });
  return { sql: wrap(db), db };
}

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const KEY_ID = "3335741209", AD_UNIT = "ca-app-pub-0000000000000000/4648493226";
const keys: RewardKeys = { get: async () => new Map([[KEY_ID, publicKey.export({ type: "spki", format: "pem" }).toString()]]) };
let transactions = 0;
/** A callback as AdMob sends it: the fields in its order, then signature and key_id. */
function ssv(ticket: string, userId: string, extra: { transactionId?: string; adUnit?: string | null; key?: typeof privateKey; keyId?: string } = {}): string {
  const fields = [["ad_network", "5450213213286189855"], ["ad_unit", extra.adUnit === undefined ? "4648493226" : extra.adUnit], ["custom_data", ticket], ["reward_amount", "1"], ["reward_item", "Reward"],
    ["timestamp", "1763740000000"], ["transaction_id", extra.transactionId ?? `tx-${++transactions}`], ["user_id", userId]].filter(([, value]) => value !== null);
  const signed = fields.map(([key, value]) => `${key}=${encodeURIComponent(value!)}`).join("&");
  const signer = createSign("SHA256"); signer.update(signed);
  const signature = signer.sign(extra.key ?? privateKey).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `/rewards/ssv?${signed}&signature=${signature}&key_id=${extra.keyId ?? KEY_ID}`;
}

async function setup(options: { premium?: Set<string>; adUnit?: string } = {}) {
  const clock = new Clock(Date.parse("2026-11-21T15:00:00Z")), { sql } = await database(), auth = new FakeAuth(clock), premium = options.premium ?? new Set<string>(), logs: string[] = [];
  const handler = rewardsHandler({ sql, auth, keys, premium: async user => premium.has(user.uid), adUnit: "adUnit" in options ? options.adUnit : AD_UNIT, now: clock.now, log: event => logs.push(event) });
  const post = (uid: string, path: string, body: object = {}) => call(handler, `/rewards${path}`, { uid, body });
  const callback = (url: string) => call(handler, url.replace(/^\/rewards/, "/rewards"), { method: "GET" });
  /** One video watched to the end: started by the app, confirmed by Google. */
  const watch = async (uid: string, kind: "link" | "download" | "local" | "audio") => {
    const started = await post(uid, "/start", { kind });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const ticket = started.body.ticket as string;
    assert.equal(started.body.userTag, accountTag(uid));
    assert.equal((await callback(ssv(ticket, started.body.userTag as string))).body.credited, true);
    assert.equal((await post(uid, "/confirm", { ticket })).body.credited, true);
    return ticket;
  };
  /** A link imported for good: a video, then the import that worked. */
  const importLink = async (uid: string, folder: string) => {
    await watch(uid, "link");
    const reserved = await post(uid, "/reserve", { kind: "link", id: `link:${folder}` });
    assert.equal(reserved.body.ok, true, JSON.stringify(reserved.body));
    await post(uid, "/commit", { id: `link:${folder}` });
  };
  return { clock, sql, premium, logs, handler, post, callback, watch, importLink };
}
const folder = (n: number) => `1AbCdEfGhIjKlMnOp${String(n).padStart(3, "0")}`;

describe("recompensas: migração", () => {
  it("só cria as tabelas de recompensa, privadas, dentro de premium (as 5 de 202611210001 e as 2 de 202611230001)", async () => {
    const { db } = await database();
    const tables = (await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'premium' and table_name like 'reward%' order by 1")).rows.map(row => row.table_name);
    assert.deepEqual(tables, ["reward_audio_chapters", "reward_credits", "reward_download_holds", "reward_links", "reward_local_grants", "reward_local_holds", "reward_tickets"]);
    const rls = (await db.query<{ relname: string; relrowsecurity: boolean }>("select relname, relrowsecurity from pg_class where relname like 'reward_%' and relkind = 'r'")).rows;
    assert.ok(rls.length === 7 && rls.every(row => row.relrowsecurity), "RLS on, no policies");
    assert.equal((await db.query("select 1 from pg_policies where schemaname = 'premium' and tablename like 'reward%'")).rows.length, 0);
    assert.equal((await db.query("select 1 from information_schema.tables where table_schema = 'public'")).rows.length, 0, "nothing outside premium");
    // Applying either twice changes nothing.
    await assert.rejects(db.exec(readFileSync(REWARDS_MIGRATION, "utf8")), /already exists/);
    await assert.rejects(db.exec(readFileSync(AUDIO_OFFLINE_MIGRATION, "utf8")), /already exists/);
  });
});

describe("recompensas: links do Google Drive", () => {
  it("exige login, só aceita os caminhos conhecidos e mostra o saldo dos últimos 30 dias", async () => {
    const { handler, post } = await setup();
    assert.equal((await call(handler, "/rewards/status")).status, 401);
    assert.equal((await post("alice", "/nothing")).body.error?.message, "UNKNOWN_ROUTE");
    assert.equal((await post("alice", "/start", { kind: "money" })).status, 400);
    assert.equal((await post("alice", "/reserve", { kind: "link", id: "../../etc" })).status, 400);
    const status = await post("alice", "/status");
    assert.deepEqual(status.body, { premium: false, downloadCredits: 0, linkCredits: 0, linksUsed: 0, linkLimit: 10, linksLeft: 10, linksRenewAt: null, localImports: 0, localCredits: 0, localNextFree: false,
      audioChaptersUnlocked: 0, audioChaptersFreeLeft: 3, audioCredits: 0, audioChaptersFree: 3, audioChaptersPerVideo: 3 });
  });

  it("cada link novo exige um vídeo confirmado pelo Google; o 'ganhou' do app sozinho não vale nada", async () => {
    const { post, callback } = await setup();
    assert.deepEqual(await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` }).then(r => [r.body.ok, r.body.reason]), [false, "NO_CREDIT"]);
    const started = await post("alice", "/start", { kind: "link" });
    // The video ended on the phone, but Google's callback did not come: nothing is credited.
    assert.equal((await post("alice", "/confirm", { ticket: started.body.ticket })).body.credited, false);
    assert.equal((await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` })).body.reason, "NO_CREDIT");
    // A forged callback (another key) is refused.
    const { privateKey: forged } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    assert.equal((await callback(ssv(started.body.ticket as string, accountTag("alice"), { key: forged }))).status, 403);
    // Google's own callback credits it, once.
    assert.equal((await callback(ssv(started.body.ticket as string, accountTag("alice")))).body.credited, true);
    const reserved = await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` });
    assert.deepEqual([reserved.body.ok, reserved.body.linksUsed, reserved.body.linksLeft, reserved.body.linkCredits], [true, 1, 9, 0]);
    await post("alice", "/commit", { id: `link:${folder(1)}` });
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.linksUsed, r.body.linksLeft]), [1, 9]);
  });

  it("o mesmo link não é cobrado de novo, nem em outro aparelho da mesma conta, nem 40 dias depois", async () => {
    const { post, importLink, clock } = await setup();
    await importLink("alice", folder(1));
    // Another device of the same account: same account, same link, no video and no new charge.
    const again = await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` });
    assert.deepEqual([again.body.ok, again.body.free, again.body.linksUsed], [true, true, 1]);
    clock.advance(40 * 86_400_000);
    assert.deepEqual(await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` }).then(r => [r.body.ok, r.body.free, r.body.linksUsed]), [true, true, 0]);
    // Another account pays for its own.
    assert.equal((await post("bob", "/reserve", { kind: "link", id: `link:${folder(1)}` })).body.reason, "NO_CREDIT");
  });

  it("importação que falha não consome a cota: o crédito volta e a nova tentativa não pede outro vídeo", async () => {
    const { post, watch } = await setup();
    await watch("alice", "link");
    await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` });
    await post("alice", "/release", { id: `link:${folder(1)}` });
    await post("alice", "/release", { id: `link:${folder(1)}` }); // repeated: nothing more
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.linkCredits, r.body.linksUsed]), [1, 0]);
    assert.equal((await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` })).body.ok, true);
  });

  it("um link abandonado no meio (app fechado) devolve o crédito depois de 2 horas", async () => {
    const { post, watch, clock } = await setup();
    await watch("alice", "link");
    await post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` });
    clock.advance(2 * 3_600_000 + 1);
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.linkCredits, r.body.linksUsed]), [1, 0]);
  });

  it("10 links em 30 dias; o 11º não pode nem começar um vídeo; a cota renova 30 dias depois do link mais antigo", async () => {
    const { post, importLink, clock } = await setup();
    const first = clock.now();
    // One link a day for 10 days.
    for (let n = 1; n <= MONTHLY_LINK_LIMIT; n++) { await importLink("alice", folder(n)); clock.advance(86_400_000); }
    const status = await post("alice", "/status");
    assert.deepEqual([status.body.linksUsed, status.body.linksLeft, status.body.linksRenewAt], [10, 0, new Date(first + LINK_QUOTA_WINDOW_MS).toISOString()]);
    const start = await post("alice", "/start", { kind: "link" });
    assert.deepEqual([start.status, start.body.error?.status, start.body.error?.message], [429, "RESOURCE_EXHAUSTED", "MONTHLY_LINK_LIMIT"]);
    assert.equal((await post("alice", "/reserve", { kind: "link", id: `link:${folder(11)}` })).body.reason, "LIMIT");
    // Links already imported still open for free.
    assert.equal((await post("alice", "/reserve", { kind: "link", id: `link:${folder(3)}` })).body.ok, true);
    // 30 days after the first link: its place is free again (the other 9 still count).
    clock.at = first + LINK_QUOTA_WINDOW_MS + 1;
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.linksUsed, r.body.linksLeft]), [9, 1]);
    await importLink("alice", folder(11));
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.linksUsed, r.body.linksLeft]), [10, 0]);
    // Forty days on, the window is empty.
    clock.at = first + 40 * 86_400_000 + LINK_QUOTA_WINDOW_MS;
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.linksUsed, r.body.linksRenewAt]), [0, null]);
  });

  it("um vídeo para link só é oferecido enquanto mais um link cabe nos 30 dias (créditos guardados contam)", async () => {
    const { post, watch, importLink } = await setup();
    for (let n = 1; n <= 9; n++) await importLink("alice", folder(n));
    await watch("alice", "link"); // the 10th, kept for later
    assert.equal((await post("alice", "/start", { kind: "link" })).body.error?.message, "MONTHLY_LINK_LIMIT");
  });

  it("a janela da cota é de 30 dias corridos", () => {
    assert.equal(LINK_QUOTA_WINDOW_MS, 30 * 86_400_000);
  });
});

describe("recompensas: downloads das pastas pessoais (regra separada: 1 vídeo = 2)", () => {
  it("um vídeo dá 2 downloads (livros, HQs, mangás); o 3º pede outro vídeo; download que falha devolve o crédito", async () => {
    const { post, watch } = await setup();
    await watch("alice", "download");
    assert.equal((await post("alice", "/status")).body.downloadCredits, 2);
    const ids = Array.from({ length: 3 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
    for (const id of ids.slice(0, 2)) assert.equal((await post("alice", "/reserve", { kind: "download", id })).body.ok, true);
    assert.equal((await post("alice", "/reserve", { kind: "download", id: ids[2] })).body.reason, "NO_CREDIT");
    await post("alice", "/release", { id: ids[0] });
    assert.equal((await post("alice", "/reserve", { kind: "download", id: ids[2] })).body.ok, true);
    // Downloads never touch the link quota, and a link id is not a download.
    assert.equal((await post("alice", "/status")).body.linksUsed, 0);
    assert.equal((await post("alice", "/reserve", { kind: "download", id: `link:${folder(1)}` })).status, 400);
  });
});

describe("recompensas: SSV do AdMob", () => {
  it("callback repetido, de outra conta, de outro bloco, vencido ou com a mesma transação não credita de novo", async () => {
    const { post, callback, clock } = await setup();
    const started = await post("alice", "/start", { kind: "link" }), ticket = started.body.ticket as string, tag = accountTag("alice");
    assert.equal((await callback(ssv(ticket, accountTag("bob")))).body.credited, false, "another account");
    assert.equal((await callback(ssv(ticket, tag, { adUnit: "1111111111" }))).body.credited, false, "another ad unit");
    const first = ssv(ticket, tag, { transactionId: "tx-same" });
    assert.equal((await callback(first)).body.credited, true);
    assert.equal((await callback(first)).body.credited, false, "Google repeating the callback");
    const second = await post("alice", "/start", { kind: "link" });
    assert.equal((await callback(ssv(second.body.ticket as string, tag, { transactionId: "tx-same" }))).body.credited, false, "a transaction credits once");
    const late = await post("alice", "/start", { kind: "link" });
    clock.advance(3_600_000 + 1);
    assert.equal((await callback(ssv(late.body.ticket as string, tag))).body.credited, false, "expired");
    assert.equal((await post("alice", "/status")).body.linkCredits, 1);
    // A ticket is the account's own: another account cannot ask about it.
    assert.equal((await post("bob", "/confirm", { ticket })).status, 404);
  });

  it("o teste 'Verificar URL' do AdMob (assinado, sem vídeo) recebe 200 e não credita nada", async () => {
    const { callback } = await setup();
    const signed = "ad_network=5450213213286189855&ad_unit=4648493226&reward_amount=1&reward_item=Reward&timestamp=1763740000000&transaction_id=123456789";
    const signer = createSign("SHA256"); signer.update(signed);
    const signature = signer.sign(privateKey).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const answer = await callback(`/rewards/ssv?${signed}&signature=${signature}&key_id=${KEY_ID}`);
    assert.deepEqual([answer.status, answer.body.ok, answer.body.credited], [200, true, false]);
    assert.equal((await callback(`/rewards/ssv?${signed}&signature=${signature.slice(0, -4)}AAAA&key_id=${KEY_ID}`)).status, 403);
  });

  it("a assinatura cobre a consulta inteira até &signature=, como o Google assina", () => {
    const url = ssv("a".repeat(64), "tag"), query = url.slice(url.indexOf("?"));
    assert.ok(verifyRewardCallback(query, new Map([[KEY_ID, publicKey.export({ type: "spki", format: "pem" }).toString()]])));
    assert.equal(verifyRewardCallback(query.replace("reward_amount=1", "reward_amount=9"), new Map([[KEY_ID, publicKey.export({ type: "spki", format: "pem" }).toString()]])), null);
  });
});

describe("recompensas: Premium, limites e exclusão de conta", () => {
  it("Premium não tem vídeo nem limite", async () => {
    const { post } = await setup({ premium: new Set(["vip"]) });
    assert.equal((await post("vip", "/status")).body.premium, true);
    for (let n = 1; n <= 12; n++) assert.equal((await post("vip", "/reserve", { kind: "link", id: `link:${folder(n)}` })).body.ok, true);
    assert.equal((await post("vip", "/start", { kind: "link" })).body.ticket, undefined);
  });

  it("no máximo 30 vídeos começados por hora", async () => {
    const { post } = await setup();
    for (let n = 0; n < STARTS_PER_HOUR; n++) assert.equal((await post("alice", "/start", { kind: "download" })).status, 200);
    assert.equal((await post("alice", "/start", { kind: "download" })).body.error?.message, "TOO_MANY_VIDEOS");
  });

  it("duas reservas ao mesmo tempo com um só crédito: só uma passa", async () => {
    const { post, watch } = await setup();
    await watch("alice", "link");
    const both = await Promise.all([post("alice", "/reserve", { kind: "link", id: `link:${folder(1)}` }), post("alice", "/reserve", { kind: "link", id: `link:${folder(2)}` })]);
    assert.deepEqual(both.map(r => r.body.ok).sort(), [false, true]);
  });

  it("conta com exclusão pedida não ganha nem gasta nada novo", async () => {
    const { post, sql } = await setup();
    await sql.query("insert into premium.account_deletions (account_tag, request_id, uid, source, status) values ($1, gen_random_uuid(), $2, 'app', 'requested')", [accountTag("alice"), "alice"]);
    assert.equal((await post("alice", "/start", { kind: "link" })).body.error?.message, "ACCOUNT_DELETION_PENDING");
  });
});

describe("recompensas: arquivos importados do aparelho (sem limite, alternando)", () => {
  const local = (n: number) => `local:00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  it("1ª com vídeo, 2ª grátis, 3ª com vídeo, 4ª grátis...; a sequência é da conta, em qualquer aparelho", async () => {
    const { post, watch } = await setup();
    const turns: string[] = [];
    for (let n = 1; n <= 6; n++) {
      let reserved = await post("alice", "/reserve", { kind: "local", id: local(n) });
      if (!reserved.body.ok) { assert.equal(reserved.body.reason, "NO_CREDIT"); await watch("alice", "local"); reserved = await post("alice", "/reserve", { kind: "local", id: local(n) }); turns.push("vídeo"); }
      else turns.push("grátis");
      assert.equal(reserved.body.ok, true);
      await post("alice", "/commit", { id: local(n) });
    }
    assert.deepEqual(turns, ["vídeo", "grátis", "vídeo", "grátis", "vídeo", "grátis"]);
    const status = await post("alice", "/status");
    assert.deepEqual([status.body.localImports, status.body.localNextFree, status.body.linksUsed], [6, false, 0], "no monthly limit, and no link quota spent");
  });

  it("vídeo concluído e importação que falha: a liberação fica para a próxima tentativa", async () => {
    const { post, watch } = await setup();
    await watch("alice", "local");
    assert.equal((await post("alice", "/reserve", { kind: "local", id: local(1) })).body.ok, true);
    await post("alice", "/release", { id: local(1) });
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.localCredits, r.body.localImports]), [1, 0]);
    assert.equal((await post("alice", "/reserve", { kind: "local", id: local(2) })).body.ok, true, "no second video");
  });

  it("vários arquivos de uma vez não ficam todos grátis: uma importação local por vez", async () => {
    const { post, watch, clock } = await setup();
    await watch("alice", "local");
    await post("alice", "/reserve", { kind: "local", id: local(1) });
    assert.equal((await post("alice", "/reserve", { kind: "local", id: local(2) })).body.reason, "BUSY");
    await post("alice", "/commit", { id: local(1) });
    assert.equal((await post("alice", "/reserve", { kind: "local", id: local(2) })).body.free, true);
    await post("alice", "/commit", { id: local(2) });
    // A commit repeated, or of an id never reserved, counts nothing.
    await post("alice", "/commit", { id: local(2) }); await post("alice", "/commit", { id: local(99) });
    assert.equal((await post("alice", "/status")).body.localImports, 2);
    // One left behind (app closed midway) frees the turn after 15 minutes, and gives back its video.
    await watch("alice", "local");
    await post("alice", "/reserve", { kind: "local", id: local(3) });
    clock.advance(LOCAL_HOLD_MS + 1);
    assert.deepEqual(await post("alice", "/status").then(r => [r.body.localCredits, r.body.localImports]), [1, 2]);
  });

  it("Premium importa sem vídeo; o id de um arquivo local nunca vale como link ou download", async () => {
    const { post } = await setup({ premium: new Set(["vip"]) });
    for (let n = 1; n <= 3; n++) assert.equal((await post("vip", "/reserve", { kind: "local", id: local(n) })).body.ok, true);
    assert.equal((await post("alice", "/reserve", { kind: "link", id: local(1) })).status, 400);
    assert.equal((await post("alice", "/reserve", { kind: "local", id: "00000000-0000-4000-8000-000000000001" })).status, 400);
  });
});

describe("recompensas: capítulos de audiolivro (3 grátis, depois 1 vídeo libera mais 3; o saldo segue entre pastas)", () => {
  const book = (n: number) => `audio:1AudioChapterFile${String(n).padStart(4, "0")}`;
  it("os 3 primeiros capítulos distintos são grátis; o 4º pede vídeo; um vídeo libera mais 3", async () => {
    const { post, watch } = await setup();
    for (const n of [1, 2, 3]) {
      const reserved = await post("alice", "/reserve", { kind: "audio", id: book(n) });
      assert.equal(reserved.body.ok, true, JSON.stringify(reserved.body)); await post("alice", "/commit", { id: book(n) });
    }
    const status = (await post("alice", "/status")).body;
    assert.deepEqual([status.audioChaptersUnlocked, status.audioChaptersFreeLeft, status.audioCredits], [3, 0, 0]);
    assert.equal((await post("alice", "/reserve", { kind: "audio", id: book(4) })).body.reason, "NO_CREDIT");
    await watch("alice", "audio");
    assert.equal((await post("alice", "/status")).body.audioCredits, 3);
    for (const n of [4, 5, 6]) { assert.equal((await post("alice", "/reserve", { kind: "audio", id: book(n) })).body.ok, true); await post("alice", "/commit", { id: book(n) }); }
    assert.equal((await post("alice", "/reserve", { kind: "audio", id: book(7) })).body.reason, "NO_CREDIT", "the 7th needs another video");
  });

  it("voltar ou ouvir de novo um capítulo, em qualquer aparelho e a qualquer tempo, nunca cobra de novo", async () => {
    const { post, clock } = await setup();
    for (const n of [1, 2, 3]) { await post("alice", "/reserve", { kind: "audio", id: book(n) }); await post("alice", "/commit", { id: book(n) }); }
    clock.advance(90 * 86_400_000);
    // The same chapter asked again (going back, hearing it again, another phone): released already, nothing spent.
    for (let i = 0; i < 5; i++) assert.deepEqual([(await post("alice", "/reserve", { kind: "audio", id: book(2) })).body.ok, (await post("alice", "/reserve", { kind: "audio", id: book(2) })).body.free], [true, true]);
    assert.equal((await post("alice", "/status")).body.audioChaptersUnlocked, 3);
    // Another account starts from its own 3 free ones.
    assert.equal((await post("bob", "/reserve", { kind: "audio", id: book(2) })).body.ok, true);
  });

  it("capítulo que não abre devolve a liberação; abandonado no meio volta sozinho em 2 horas", async () => {
    const { post, watch, clock } = await setup();
    for (const n of [1, 2, 3]) { await post("alice", "/reserve", { kind: "audio", id: book(n) }); await post("alice", "/commit", { id: book(n) }); }
    await watch("alice", "audio");
    await post("alice", "/reserve", { kind: "audio", id: book(4) });
    assert.equal((await post("alice", "/status")).body.audioCredits, 2);
    await post("alice", "/release", { id: book(4) });
    assert.deepEqual([(await post("alice", "/status")).body.audioCredits, (await post("alice", "/status")).body.audioChaptersUnlocked], [3, 3]);
    await post("alice", "/reserve", { kind: "audio", id: book(5) });
    clock.advance(2 * 3_600_000 + 1);
    assert.deepEqual([(await post("alice", "/status")).body.audioCredits, (await post("alice", "/status")).body.audioChaptersUnlocked], [3, 3]);
  });

  it("o id de um capítulo não vale como link, download ou importação local", async () => {
    const { post } = await setup();
    assert.equal((await post("alice", "/reserve", { kind: "link", id: book(1) })).status, 400);
    assert.equal((await post("alice", "/reserve", { kind: "audio", id: "link:1AbCdEfGhIjKlMnOp001" })).status, 400);
    assert.equal((await post("alice", "/reserve", { kind: "audio", id: "audio:../x" })).status, 400);
  });
});

describe("recompensas: importação local offline (autorização de uso único, conta e validade)", () => {
  const local = (n: number) => `local:00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  /** One paid device import: a video, then the import that worked. */
  const paidImport = async (ctx: Awaited<ReturnType<typeof setup>>, uid: string, n: number) => {
    await ctx.watch(uid, "local");
    assert.equal((await ctx.post(uid, "/reserve", { kind: "local", id: local(n) })).body.ok, true);
    await ctx.post(uid, "/commit", { id: local(n) });
  };
  it("só concede quando a próxima é a gratuita; uma por vez; enquanto está fora, outro aparelho paga a próxima", async () => {
    const ctx = await setup(), { post } = ctx;
    assert.equal((await post("alice", "/offline-grant")).body.reason, "NOT_FREE", "the 1st import needs a video");
    await paidImport(ctx, "alice", 1);
    const given = (await post("alice", "/offline-grant")).body;
    assert.match(String(given.grant), /^[a-f0-9]{64}$/); assert.equal(given.userTag, accountTag("alice"));
    assert.equal((await post("alice", "/offline-grant")).body.reason, "GRANT_OUT", "one grant at a time");
    assert.equal((await post("alice", "/status")).body.localNextFree, false);
    // Another phone of the same account: its next import is the paid one now.
    assert.equal((await post("alice", "/reserve", { kind: "local", id: local(2) })).body.reason, "NO_CREDIT");
  });

  it("usada offline e confirmada depois: conta uma vez, só para a própria conta; a seguinte pede vídeo", async () => {
    const ctx = await setup(), { post } = ctx;
    await paidImport(ctx, "alice", 1);
    const grant = (await post("alice", "/offline-grant")).body.grant as string;
    ctx.clock.advance(2 * 86_400_000);
    assert.equal((await post("bob", "/offline-redeem", { grant, id: local(2) })).body.reason, "UNKNOWN_GRANT", "another account");
    assert.deepEqual((await post("alice", "/offline-redeem", { grant, id: local(2) })).body, { ok: true });
    assert.deepEqual((await post("alice", "/offline-redeem", { grant, id: local(3) })).body, { ok: true, already: true }, "replayed: counted once");
    const status = (await post("alice", "/status")).body;
    assert.deepEqual([status.localImports, status.localNextFree], [2, false]);
    assert.equal((await post("alice", "/reserve", { kind: "local", id: local(4) })).body.reason, "NO_CREDIT");
    assert.equal((await post("alice", "/offline-grant")).body.reason, "NOT_FREE");
  });

  it("autorização nunca confirmada devolve a vez gratuita; confirmação atrasada demais é recusada", async () => {
    const ctx = await setup(), { post } = ctx;
    await paidImport(ctx, "alice", 1);
    const grant = (await post("alice", "/offline-grant")).body.grant as string;
    ctx.clock.advance(17 * 86_400_000 + 1);
    assert.equal((await post("alice", "/status")).body.localNextFree, true, "the free turn is back");
    assert.equal((await post("alice", "/offline-redeem", { grant, id: local(2) })).body.ok, false);
  });

  it("devolver uma autorização não usada libera a vez na hora; códigos inventados não valem nada", async () => {
    const ctx = await setup(), { post } = ctx;
    await paidImport(ctx, "alice", 1);
    const grant = (await post("alice", "/offline-grant")).body.grant as string;
    await post("alice", "/offline-release", { grant });
    assert.equal((await post("alice", "/status")).body.localNextFree, true);
    assert.equal((await post("alice", "/offline-redeem", { grant: "f".repeat(64), id: local(2) })).body.reason, "UNKNOWN_GRANT");
    assert.equal((await post("alice", "/offline-redeem", { grant: "xyz", id: local(2) })).status, 400);
    assert.equal((await post("alice", "/offline-redeem", { grant, id: "link:1AbCdEfGhIjKlMnOp001" })).status, 400);
    assert.equal((await post("alice", "/status")).body.localImports, 1);
  });

  it("Premium não precisa de autorização", async () => {
    const { post } = await setup({ premium: new Set(["carol"]) });
    assert.deepEqual((await post("carol", "/offline-grant")).body, { grant: null, useBy: null, premium: true });
  });
});

describe("recompensas: SSV estrito (bloco configurado obrigatório, falsificação e repetição)", () => {
  it("sem ADMOB_REWARDED_AD_UNIT, com bloco inválido ou de teste do Google: nenhum vídeo começa e nada é creditado", async () => {
    for (const adUnit of [undefined, "", "4648493226", "ca-app-pub-3940256099942544/5224354917", "ca-app-pub-0000000000000000/46484932"]) {
      const { post, callback, sql, logs } = await setup({ adUnit });
      const started = await post("alice", "/start", { kind: "link" });
      assert.deepEqual([started.status, started.body.error?.message], [412, "REWARDS_NOT_CONFIGURED"], String(adUnit));
      // A ticket made before the unit was removed: its callback still credits nothing.
      const ticket = "a".repeat(64);
      await sql.query("insert into premium.reward_tickets (ticket, uid, kind, expires_at) values ($1, 'alice', 'link', now() + interval '1 hour')", [ticket]);
      assert.equal((await callback(ssv(ticket, accountTag("alice")))).body.credited, false, String(adUnit));
      assert.ok(logs.includes("REWARD_SSV_REFUSED"));
    }
  });

  it("callback sem ad_unit ou de outro bloco não credita", async () => {
    const { post, callback } = await setup();
    const ticket = (await post("alice", "/start", { kind: "download" })).body.ticket as string, tag = accountTag("alice");
    assert.equal((await callback(ssv(ticket, tag, { adUnit: null }))).body.credited, false, "no ad_unit");
    assert.equal((await callback(ssv(ticket, tag, { adUnit: "1111111111" }))).body.credited, false, "another unit");
    assert.equal((await callback(ssv(ticket, tag, { adUnit: "ca-app-pub-0000000000000000/1111111111" }))).body.credited, false, "another full id");
    assert.equal((await callback(ssv(ticket, tag, { adUnit: "ca-app-pub-0000000000000000/4648493226" }))).body.credited, true, "the configured unit, as a full id");
  });

  it("assinatura falsa, chave desconhecida, consulta adulterada ou sem assinatura: 403 e nada creditado", async () => {
    const { post, callback } = await setup();
    const ticket = (await post("alice", "/start", { kind: "link" })).body.ticket as string, tag = accountTag("alice");
    const forger = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    assert.equal((await callback(ssv(ticket, tag, { key: forger }))).status, 403, "signed by someone else");
    assert.equal((await callback(ssv(ticket, tag, { keyId: "999" }))).status, 403, "a key Google does not have");
    const good = ssv(ticket, tag);
    assert.equal((await callback(good.replace(`user_id=${tag}`, `user_id=${accountTag("bob")}`))).status, 403, "the account changed after signing");
    assert.equal((await callback(good.replace("reward_amount=1", "reward_amount=100"))).status, 403, "the reward changed after signing");
    assert.equal((await callback(good.slice(0, good.indexOf("&signature=")))).status, 403, "no signature");
    assert.equal((await post("alice", "/status")).body.linkCredits, 0);
    // The real one still works once, and only once.
    assert.equal((await callback(good)).body.credited, true);
    assert.equal((await callback(good)).body.credited, false);
    assert.equal((await post("alice", "/status")).body.linkCredits, 1);
  });

  it("o 'ganhou' do app nunca credita: /confirm só lê, e a mesma transação não serve para outro ticket nem outra conta", async () => {
    const { post, callback } = await setup();
    const first = (await post("alice", "/start", { kind: "audio" })).body.ticket as string;
    assert.equal((await post("alice", "/confirm", { ticket: first })).body.credited, false);
    assert.equal((await post("alice", "/status")).body.audioCredits, 0);
    assert.equal((await callback(ssv(first, accountTag("alice"), { transactionId: "tx-once" }))).body.credited, true);
    const other = (await post("bob", "/start", { kind: "audio" })).body.ticket as string;
    assert.equal((await callback(ssv(other, accountTag("bob"), { transactionId: "tx-once" }))).body.credited, false);
    assert.deepEqual([(await post("alice", "/status")).body.audioCredits, (await post("bob", "/status")).body.audioCredits], [3, 0]);
  });
});
