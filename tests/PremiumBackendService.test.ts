import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accountTag, hashEmail, hashToken } from "../supabase/functions/_shared/entitlement.ts";
import { premiumHandler, LIMITS } from "../supabase/functions/_shared/premiumService.ts";
import { CRON_SECRET, Clock, FakeAuth, FakePlay, call, database, subscription } from "./support/PremiumBackendHarness.ts";

const DAY = 86_400_000;
const TOKEN = "play-purchase-token-0001", OTHER_TOKEN = "play-purchase-token-0002";

async function setup(options: { cronSecret?: string } = {}) {
  const clock = new Clock(), sql = await database(), play = new FakePlay(), auth = new FakeAuth(clock), logs: string[] = [];
  const handler = premiumHandler({ sql, play, auth, cronSecret: options.cronSecret ?? CRON_SECRET, now: clock.now, log: (event, data) => logs.push(`${event} ${JSON.stringify(data ?? {})}`) });
  const later = (days: number) => new Date(clock.now() + days * DAY).toISOString();
  const verify = (uid: string, purchaseToken = TOKEN, extra: object = {}) => call(handler, "/premium/verify", { uid, body: { productId: "lumeo_premium", purchaseToken, kind: "subscription", ...extra } });
  const entitlement = (uid: string) => call(handler, "/premium/entitlement", { uid });
  const cron = () => call(handler, "/premium/cron", { headers: { "x-lumeo-cron": CRON_SECRET } });
  return { clock, sql, play, auth, logs, handler, later, verify, entitlement, cron };
}

describe("Premium backend: purchases", () => {
  it("refuses requests without a Firebase sign-in, other methods and unknown routes", async () => {
    const { handler } = await setup();
    assert.equal((await call(handler, "/premium/entitlement")).status, 401);
    assert.equal((await call(handler, "/premium/entitlement", { headers: { authorization: "Bearer not-a-valid-firebase-token-x" } })).status, 401);
    assert.equal((await call(handler, "/premium/entitlement", { uid: "alice", method: "GET" })).status, 405);
    assert.equal((await call(handler, "/premium/nothing", { uid: "alice" })).body.error?.message, "UNKNOWN_ROUTE");
  });

  it("a paid subscription is verified, tied to the account, acknowledged once and gives Premium", async () => {
    const { play, verify, later, sql } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    const first = await verify("alice");
    assert.equal(first.status, 200);
    assert.deepEqual({ premium: first.body.premium, source: first.body.source, expiresAt: first.body.expiresAt, acknowledged: first.body.acknowledged }, { premium: true, source: "play_subscription", expiresAt: later(365), acknowledged: true });
    assert.deepEqual(first.body.confirmed, [hashToken(TOKEN)]);
    assert.deepEqual(play.acks, [`subscription:lumeo_premium:${TOKEN}`]);
    // Sent again (the app retries on every start): no second acknowledgement.
    assert.equal((await verify("alice")).body.premium, true);
    assert.equal(play.acks.length, 1);
    const [row] = await sql.query<{ uid: string; acknowledged: boolean }>("select uid, acknowledged from premium.play_purchases");
    assert.deepEqual({ ...row }, { uid: "alice", acknowledged: true });
  });

  it("a failed acknowledgement keeps Premium, and the daily job acknowledges it before Play refunds", async () => {
    const { play, verify, later, cron, sql } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    play.failAck = true;
    const answer = await verify("alice");
    assert.equal(answer.body.premium, true); assert.equal(answer.body.acknowledged, false);
    play.failAck = false;
    assert.equal((await cron()).status, 200);
    assert.deepEqual(play.acks, [`subscription:lumeo_premium:${TOKEN}`]);
    assert.equal((await sql.query<{ acknowledged: boolean }>("select acknowledged from premium.play_purchases"))[0]?.acknowledged, true);
  });

  it("a purchase Play names as another account's, or already linked to another account, is refused", async () => {
    const { play, verify, later, sql } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("bob"), later(365)));
    const stolen = await verify("alice");
    assert.equal(stolen.status, 403); assert.equal(stolen.body.error?.message, "PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT");
    assert.equal((await sql.query("select 1 from premium.play_purchases")).length, 0);
    assert.equal(play.acks.length, 0, "never acknowledged for the wrong account");
    // Without the account tag (bought elsewhere) the first verified account keeps it.
    play.subscriptions.set(OTHER_TOKEN, subscription(null, later(365)));
    assert.equal((await verify("bob", OTHER_TOKEN)).status, 200);
    assert.equal((await verify("alice", OTHER_TOKEN)).body.error?.message, "PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT");
  });

  it("unknown products, invalid tokens and Play being down are told apart", async () => {
    const { play, verify, later, logs } = await setup();
    assert.equal((await verify("alice", TOKEN, { productId: "another_app" })).body.error?.message, "UNKNOWN_PRODUCT");
    assert.equal((await verify("alice", "short")).body.error?.message, "INVALID_TOKEN");
    const missing = await verify("alice");
    assert.equal(missing.status, 400); assert.equal(missing.body.error?.message, "INVALID_PURCHASE");
    play.subscriptions.set(TOKEN, { ...subscription(accountTag("alice"), later(30)), lineItems: [{ productId: "another_app_sub", expiryTime: later(30) }] });
    assert.equal((await verify("alice")).body.error?.message, "UNKNOWN_PRODUCT");
    play.down = true;
    const down = await verify("alice");
    assert.equal(down.status, 503); assert.equal(down.body.error?.message, "PLAY_VERIFY_FAILED");
    assert.ok(!logs.join("\n").includes("secret-token"), "a network error's URL (with the token) never reaches the logs");
  });

  it("a pending payment gives nothing and is not acknowledged", async () => {
    const { play, verify, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365), "SUBSCRIPTION_STATE_PENDING"));
    const answer = await verify("alice");
    assert.equal(answer.body.premium, false); assert.equal(play.acks.length, 0);
  });

  it("renewal: once the paid year ends, Play is read again and the new date is given", async () => {
    const { play, verify, entitlement, clock, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365), "SUBSCRIPTION_STATE_ACTIVE", true));
    await verify("alice");
    const renewed = later(730);
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), renewed, "SUBSCRIPTION_STATE_ACTIVE", true));
    clock.advance(366 * DAY);
    const answer = await entitlement("alice");
    assert.deepEqual([answer.body.premium, answer.body.expiresAt], [true, renewed]);
  });

  it("canceled keeps Premium until the paid date, then the free plan; grace gives it, on hold does not", async () => {
    const { play, verify, entitlement, clock, later } = await setup();
    const end = later(10);
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), end, "SUBSCRIPTION_STATE_CANCELED", true));
    assert.equal((await verify("alice")).body.premium, true);
    clock.advance(11 * DAY);
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), end, "SUBSCRIPTION_STATE_EXPIRED", true));
    assert.equal((await entitlement("alice")).body.premium, false);
    play.subscriptions.set(OTHER_TOKEN, subscription(accountTag("alice"), later(3), "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", true));
    assert.equal((await verify("alice", OTHER_TOKEN)).body.premium, true);
    play.subscriptions.set(OTHER_TOKEN, subscription(accountTag("alice"), later(3), "SUBSCRIPTION_STATE_ON_HOLD", true));
    clock.advance(DAY);
    assert.equal((await entitlement("alice")).body.premium, false);
  });

  it("refund: the daily job finds the voided purchase and only that purchase stops giving Premium", async () => {
    const { play, verify, entitlement, cron, later, sql } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    play.subscriptions.set(OTHER_TOKEN, subscription(accountTag("bob"), later(365)));
    await verify("alice"); await verify("bob", OTHER_TOKEN);
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365), "SUBSCRIPTION_STATE_EXPIRED", true));
    play.voidedPurchases = [{ purchaseToken: TOKEN, voidedTimeMillis: String(Date.parse(later(0))), voidedReason: 1, voidedSource: 0 }];
    const run = await cron();
    assert.equal(run.body.voided, 1);
    assert.ok(play.voidedSince[0]! >= Date.parse(later(0)) - 29 * DAY, "never more than 29 days back: Play refuses 30 with HTTP 400");
    assert.equal((await entitlement("alice")).body.premium, false);
    assert.equal((await entitlement("bob")).body.premium, true);
    const [row] = await sql.query<{ voided_reason: number; active: boolean }>("select voided_reason, active from premium.play_purchases where uid = 'alice'");
    assert.deepEqual({ ...row }, { voided_reason: 1, active: false });
  });

  it("a refund Play did not revoke (access kept by the developer) stays as Play says", async () => {
    const { play, verify, entitlement, cron, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    await verify("alice");
    play.voidedPurchases = [{ purchaseToken: TOKEN, voidedTimeMillis: String(Date.parse(later(0))), voidedReason: 0, voidedSource: 1 }];
    await cron();
    assert.equal((await entitlement("alice")).body.premium, true);
  });

  it("a new phone or reinstall: the account has Premium with no purchase on the device", async () => {
    const { play, verify, entitlement, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    await verify("alice");
    const answer = await entitlement("alice");
    assert.equal(answer.body.premium, true);
    assert.equal((await entitlement("carol")).body.premium, false, "another account gets nothing");
  });

  it("restoring verifies every purchase Play lists and tells each one apart", async () => {
    const { play, handler, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    const answer = await call(handler, "/premium/restore", { uid: "alice", body: { purchases: [{ productId: "lumeo_premium", purchaseToken: TOKEN, kind: "subscription" }, { productId: "lumeo_premium", purchaseToken: OTHER_TOKEN, kind: "subscription" }] } });
    assert.equal(answer.body.premium, true);
    assert.deepEqual(answer.body.results, [{ productId: "lumeo_premium", status: "OK" }, { productId: "lumeo_premium", status: "INVALID_PURCHASE" }]);
    assert.equal((await call(handler, "/premium/restore", { uid: "alice", body: { purchases: Array.from({ length: 11 }, () => ({})) } })).body.error?.message, "INVALID_PURCHASES");
  });

  it("Play down while asking: the stored answer stands and nobody loses Premium", async () => {
    const { play, verify, entitlement, clock, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    await verify("alice");
    play.down = true; clock.advance(2 * DAY);
    const answer = await entitlement("alice");
    assert.equal(answer.status, 200); assert.equal(answer.body.premium, true);
  });

  it("with Premium from Play, Play is asked again at most once a day", async () => {
    const { play, verify, entitlement, clock, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    await verify("alice");
    await entitlement("alice"); const afterFirst = play.calls;
    await entitlement("alice"); await entitlement("alice");
    assert.equal(play.calls, afterFirst);
    clock.advance(DAY + 1);
    await entitlement("alice");
    assert.equal(play.calls, afterFirst + 1);
  });

  it("subscribing again: the new token supersedes the one Play links it to", async () => {
    const { play, verify, sql, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    await verify("alice");
    play.subscriptions.set(OTHER_TOKEN, subscription(accountTag("alice"), later(400), "SUBSCRIPTION_STATE_ACTIVE", false, { linkedPurchaseToken: TOKEN }));
    assert.equal((await verify("alice", OTHER_TOKEN)).body.expiresAt, later(400));
    const rows = await sql.query<{ token_hash: string; state: string; active: boolean }>("select token_hash, state, active from premium.play_purchases order by created_at, token_hash");
    assert.deepEqual(rows.find(row => row.token_hash === hashToken(TOKEN)), { token_hash: hashToken(TOKEN), state: "SUPERSEDED", active: false });
  });

  it("the old lifetime purchase is still honored and acknowledged", async () => {
    const { play, handler } = await setup();
    play.products.set(`lumeo_premium_lifetime:${TOKEN}`, { purchaseState: 0, acknowledgementState: 0, obfuscatedExternalAccountId: accountTag("alice") });
    const answer = await call(handler, "/premium/verify", { uid: "alice", body: { productId: "lumeo_premium_lifetime", purchaseToken: TOKEN, kind: "lifetime" } });
    assert.deepEqual([answer.body.premium, answer.body.source, answer.body.acknowledged], [true, "play_lifetime", true]);
    assert.deepEqual(play.acks, [`product:lumeo_premium_lifetime:${TOKEN}`]);
    assert.deepEqual(answer.body.confirmed, []);
  });
});

describe("Premium backend: selling only while purchases can be confirmed", () => {
  it("starts closed; opens for the listed test accounts, then for everyone, only with Play's credentials accepted", async () => {
    const { handler, play, sql } = await setup();
    const health = async (uid: string) => (await call(handler, "/premium/health", { uid })).body;
    assert.deepEqual(await health("alice"), { purchasesEnabled: false, reason: "PAUSED" }, "a fresh install sells nothing");
    await sql.query("update premium.settings set value = $1::jsonb where key = 'purchase_testers'", [JSON.stringify(["tester"])]);
    assert.deepEqual(await health("tester"), { purchasesEnabled: true });
    assert.deepEqual(await health("alice"), { purchasesEnabled: false, reason: "PAUSED" }, "everyone else still waits");
    await sql.query("update premium.settings set value = 'true'::jsonb where key = 'purchases_enabled'");
    assert.deepEqual(await health("alice"), { purchasesEnabled: true });
    play.credentials = false;
    assert.deepEqual(await health("alice"), { purchasesEnabled: false, reason: "PLAY_UNAVAILABLE" });
  });

  it("the purchase switch never removes anyone's Premium", async () => {
    const { handler, play, sql, verify, entitlement, later } = await setup();
    play.subscriptions.set(TOKEN, subscription(accountTag("alice"), later(365)));
    await verify("alice");
    await sql.query("update premium.settings set value = 'false'::jsonb where key = 'purchases_enabled'");
    assert.equal((await entitlement("alice")).body.premium, true);
    assert.equal((await call(handler, "/premium/health", { uid: "alice" })).body.purchasesEnabled, false);
  });

  it("too many requests from one account in an hour are refused (the Play quota is shared)", async () => {
    const { entitlement, clock } = await setup();
    for (let i = 0; i < LIMITS.entitlement; i++) assert.equal((await entitlement("alice")).status, 200);
    const refused = await entitlement("alice");
    assert.equal(refused.status, 429); assert.equal(refused.body.error?.message, "TOO_MANY_REQUESTS");
    assert.equal((await entitlement("bob")).status, 200, "other accounts are not affected");
    clock.advance(3_600_001);
    assert.equal((await entitlement("alice")).status, 200);
  });

  it("the daily job needs its secret, and stays closed while the secret is not configured", async () => {
    const { handler } = await setup();
    assert.equal((await call(handler, "/premium/cron")).status, 403);
    assert.equal((await call(handler, "/premium/cron", { headers: { "x-lumeo-cron": "x".repeat(40) } })).status, 403);
    const closed = await setup({ cronSecret: "" });
    assert.equal((await call(closed.handler, "/premium/cron", { headers: { "x-lumeo-cron": "" } })).status, 503);
  });
});

describe("Premium backend: Hotmart buyers keep what they have", () => {
  it("an approved Hotmart order gives Premium to the same verified e-mail, without Google Play", async () => {
    const { sql, entitlement, auth, play } = await setup();
    await sql.query("insert into premium.hotmart_buyers (email_hash, purchases) values ($1, $2::jsonb)", [hashEmail("alice@example.com"), JSON.stringify({ order1: { productId: "123", status: "approved", event: "PURCHASE_APPROVED", at: 1 } })]);
    const answer = await entitlement("alice");
    assert.deepEqual([answer.body.premium, answer.body.source, answer.body.expiresAt], [true, "hotmart", null]);
    assert.equal(play.calls, 0, "Hotmart Premium never depends on Play");
    auth.users.set("alice", { emailVerified: false });
    assert.equal((await entitlement("alice")).body.premium, false, "an unverified e-mail is not proof of the purchase");
  });

  it("a refunded Hotmart order does not remove another approved one, and nothing is written for buyers", async () => {
    const { sql, entitlement } = await setup();
    await sql.query("insert into premium.hotmart_buyers (email_hash, purchases) values ($1, $2::jsonb)", [hashEmail("alice@example.com"), JSON.stringify({ a: { productId: "1", status: "revoked", event: "PURCHASE_REFUNDED", at: 2 }, b: { productId: "2", status: "approved", event: "PURCHASE_APPROVED", at: 1 } })]);
    assert.equal((await entitlement("alice")).body.premium, true);
    assert.equal((await sql.query("select 1 from premium.hotmart_buyers")).length, 1);
  });
});
