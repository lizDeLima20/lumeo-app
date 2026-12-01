import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, afterEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createSign, generateKeyPairSync } from "node:crypto";
import { hashedAudioHoldId, hashedLinkHoldId } from "../src/monetization/DriveRewardIds";
import { audioChapterKey, linkKey, linkKeyOf, rewardsHandler, type RewardKeys } from "../supabase/functions/_shared/rewardsService.ts";
import type { Sql } from "../supabase/functions/_shared/sql.ts";
import { AUDIO_OFFLINE_MIGRATION, Clock, FakeAuth, MIGRATION, REWARDS_MIGRATION, call } from "./support/PremiumBackendHarness.ts";

/* Minimizing the Drive data the rewards server receives: the phone can send the hash it already keeps
 * instead of the Drive id. Same key either way (nothing charged twice); older servers refuse it. */
const open: PGlite[] = []; let migrated: Promise<PGlite> | null = null; const perTest: PGlite[] = [];
after(async () => { for (const db of open.splice(0)) await db.close().catch(() => undefined); });
afterEach(async () => { for (const db of perTest.splice(0)) await db.close().catch(() => undefined); });
async function database(): Promise<Sql> {
  migrated ??= PGlite.create().then(async db => { open.push(db); for (const file of [MIGRATION, REWARDS_MIGRATION, AUDIO_OFFLINE_MIGRATION]) await db.exec(readFileSync(file, "utf8")); return db; });
  const db = await (await migrated).clone(); perTest.push(db);
  const wrap = (runner: { query: PGlite["query"] }): Sql => ({ query: async <T>(text: string, params: readonly unknown[] = []) => (await runner.query<T>(text, params as unknown[])).rows, transaction: work => db.transaction(tx => work(wrap(tx))) });
  return wrap(db);
}
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const keys: RewardKeys = { get: async () => new Map([["1", publicKey.export({ type: "spki", format: "pem" }).toString()]]) };
let tx = 0;
async function setup() {
  const clock = new Clock(Date.parse("2026-11-30T12:00:00Z")), sql = await database(), auth = new FakeAuth(clock);
  const handler = rewardsHandler({ sql, auth, keys, premium: async () => false, adUnit: "ca-app-pub-0000000000000000/4648493226", now: clock.now, log: () => undefined });
  const post = (uid: string, path: string, body: object = {}) => call(handler, `/rewards${path}`, { uid, body });
  const watch = async (uid: string, kind: "link" | "audio") => {
    const started = await post(uid, "/start", { kind }), ticket = started.body.ticket as string, tag = started.body.userTag as string;
    const fields = [["ad_network", "5450213213286189855"], ["ad_unit", "4648493226"], ["custom_data", ticket], ["reward_amount", "1"], ["reward_item", "Reward"], ["timestamp", "1763740000000"], ["transaction_id", `t-${++tx}`], ["user_id", tag]];
    const signed = fields.map(([key, value]) => `${key}=${encodeURIComponent(value!)}`).join("&"), signer = createSign("SHA256"); signer.update(signed);
    const signature = signer.sign(privateKey).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await call(handler, `/rewards/ssv?${signed}&signature=${signature}&key_id=1`, { method: "GET" });
    await post(uid, "/confirm", { ticket });
  };
  return { sql, post, watch };
}
const FOLDER = "1AbCdEfGhIjKlMnOp001", CHAPTER = "1ZyXwVuTsRqPoNmLk042";

describe("Recompensas: o ID do Drive pode ficar no aparelho", () => {
  it("o hash feito no celular é exatamente a chave que o servidor já guarda", async () => {
    assert.equal(await hashedLinkHoldId(FOLDER), `link:~${linkKey(FOLDER)}`);
    assert.equal(await hashedAudioHoldId(CHAPTER), `audio:~${audioChapterKey(CHAPTER)}`);
    assert.equal(linkKeyOf(`~${linkKey(FOLDER)}`), linkKeyOf(FOLDER));
  });

  it("pasta paga com o ID (app atual) não é cobrada de novo quando chega como hash (app futuro), e vice-versa", async () => {
    const { post, watch, sql } = await setup();
    await watch("alice", "link");
    assert.equal((await post("alice", "/reserve", { kind: "link", id: `link:${FOLDER}` })).body.ok, true);
    await post("alice", "/commit", { id: await hashedLinkHoldId(FOLDER) });
    const again = await post("alice", "/reserve", { kind: "link", id: await hashedLinkHoldId(FOLDER) });
    assert.deepEqual([again.body.ok, again.body.free], [true, true]);
    const rows = await sql.query<{ link_key: string; state: string }>("select link_key, state from premium.reward_links where uid = 'alice'");
    assert.deepEqual(rows, [{ link_key: linkKey(FOLDER), state: "committed" }]);
    // A failed import gives the credit back whichever form the release uses.
    await watch("alice", "link");
    const other = "1AbCdEfGhIjKlMnOp002";
    assert.equal((await post("alice", "/reserve", { kind: "link", id: await hashedLinkHoldId(other) })).body.ok, true);
    await post("alice", "/release", { id: `link:${other}` });
    assert.equal((await sql.query("select 1 from premium.reward_links where uid = 'alice' and link_key = $1", [linkKey(other)])).length, 0);
  });

  it("capítulo de audiolivro: o mesmo, sem cobrar duas vezes", async () => {
    const { post } = await setup();
    const first = await post("alice", "/reserve", { kind: "audio", id: `audio:${CHAPTER}` });
    assert.equal(first.body.ok, true);
    await post("alice", "/commit", { id: await hashedAudioHoldId(CHAPTER) });
    const again = await post("alice", "/reserve", { kind: "audio", id: await hashedAudioHoldId(CHAPTER) });
    assert.deepEqual([again.body.ok, again.body.free], [true, true]);
  });

  it("formatos inválidos continuam recusados; o servidor atual (antes desta mudança) recusa o '~' em vez de cobrar de novo", async () => {
    const { post } = await setup();
    for (const id of ["link:~abc", `link:~${"g".repeat(64)}`, `link:~${"a".repeat(65)}`, "audio:~", "link:../x"]) assert.equal((await post("alice", "/reserve", { kind: "link", id })).status, 400, id);
    const previous = execFileSync("git", ["show", "528e56f:supabase/functions/_shared/rewardsService.ts"], { encoding: "utf8" });
    const pattern = new RegExp(/function holdId\(value: unknown\): string \{ return text\(value, \/(.+)\/, "ID"\); \}/.exec(previous)![1]!);
    assert.equal(pattern.test(`link:${FOLDER}`), true);
    assert.equal(pattern.test(await hashedLinkHoldId(FOLDER)), false, "o servidor publicado recusa: nunca grava uma chave errada");
  });

  it("ainda não ligado no app: a ordem é servidor primeiro, depois uma versão nova do app", () => {
    const users = spawnSync("grep", ["-rl", "DriveRewardIds", "src"], { encoding: "utf8" }).stdout.trim();
    assert.equal(users, "", "nenhum arquivo do app usa isso ainda");
  });
});
