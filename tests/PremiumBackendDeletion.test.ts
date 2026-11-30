import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { DELETION_FAMILIES, type DeletionApproval } from "../supabase/functions/_shared/accountDeletionPolicy.ts";
import { accountAdminHandler, accountHandler, SUPPORT_CONTACT } from "../supabase/functions/_shared/accountService.ts";
import { accountTag, hashEmail, hashToken } from "../supabase/functions/_shared/entitlement.ts";
import { premiumHandler } from "../supabase/functions/_shared/premiumService.ts";
import { ADMIN_SECRET, CRON_SECRET, Clock, FakeAdmin, FakeAuth, FakePlay, call, database, subscription } from "./support/PremiumBackendHarness.ts";

const TOKEN = "play-purchase-token-0001";

async function setup(options: { admin?: boolean; adminSecret?: string; rewards?: boolean } = {}) {
  const clock = new Clock(), sql = await database({ rewards: options.rewards }), auth = new FakeAuth(clock), admin = new FakeAdmin(), play = new FakePlay();
  const deps = { sql, auth, admin: options.admin === false ? null : admin, adminToken: options.adminSecret ?? ADMIN_SECRET, now: clock.now, log: () => undefined };
  const app = accountHandler(deps), operator = accountAdminHandler(deps);
  const premium = premiumHandler({ sql, play, auth, cronSecret: CRON_SECRET, now: clock.now, log: () => undefined });
  const asAdmin = (path: string, body: object) => call(operator, `/account-admin${path}`, { body, headers: { "x-lumeo-admin": ADMIN_SECRET } });
  const request = (uid: string, confirmation: unknown = "DELETE_ACCOUNT_AND_DATA") => call(app, "/account/deletion", { uid, body: { confirmation } });
  /** Alice with a paid subscription and a Hotmart purchase, as a real account would have. */
  const customer = async (uid = "alice") => {
    admin.add(uid);
    play.subscriptions.set(TOKEN, subscription(accountTag(uid), new Date(clock.now() + 300 * 86_400_000).toISOString()));
    assert.equal((await call(premium, "/premium/verify", { uid, body: { productId: "lumeo_premium", purchaseToken: TOKEN, kind: "subscription" } })).body.premium, true);
    await call(premium, "/premium/entitlement", { uid });
    await sql.query("insert into premium.hotmart_buyers (email_hash, purchases) values ($1, $2::jsonb)", [hashEmail(`${uid}@example.com`), JSON.stringify({ o: { productId: "1", status: "approved", event: "PURCHASE_APPROVED", at: 1 } })]);
  };
  const approval = (digest: string, retain: Partial<Record<string, string[]>> = {}): DeletionApproval => ({
    inventoryDigest: digest, legalReviewCompleted: true, externalStoresReviewed: true, purchaseRightsDecision: "TEST ONLY: reviewed", guardBasis: "TEST ONLY: guard", guardReviewCondition: "TEST ONLY: review",
    decisions: Object.fromEntries(DELETION_FAMILIES.map(family => [family, retain[family] ? { action: "retain", basis: "TEST ONLY: legal hold", reviewCondition: "TEST ONLY: hold ends", fields: retain[family] } : { action: "delete", basis: "TEST ONLY: requested", reviewCondition: "", fields: [] }])) as DeletionApproval["decisions"],
  });
  return { clock, sql, auth, admin, play, app, operator, premium, asAdmin, request, customer, approval };
}

describe("account deletion: the request in the app", () => {
  it("needs the explicit confirmation, a verified e-mail and a sign-in of the last five minutes", async () => {
    const { request, auth, admin, clock } = await setup();
    admin.add("alice");
    assert.equal((await request("alice", true)).body.error?.message, "CONFIRMATION_REQUIRED");
    auth.users.set("alice", { authTime: clock.now() / 1000 - 301 });
    assert.equal((await request("alice")).body.error?.message, "RECENT_LOGIN_REQUIRED");
    auth.users.set("alice", { emailVerified: false });
    assert.equal((await request("alice")).body.error?.message, "VERIFIED_ACCOUNT_REQUIRED");
  });

  it("checks the account in Firebase: disabled, unverified or signed out everywhere since is refused", async () => {
    const { request, admin, clock } = await setup();
    admin.add("alice", { disabled: true });
    assert.equal((await request("alice")).status, 401);
    admin.add("alice", { validSince: clock.now() / 1000 });
    assert.equal((await request("alice")).body.error?.message, "TOKEN_REVOKED");
    assert.equal((await request("nobody")).body.error?.message, "VERIFIED_ACCOUNT_REQUIRED");
  });

  it("without the Firebase administrator key the request says the service is unavailable (the app's message)", async () => {
    const { request } = await setup({ admin: false });
    const answer = await request("alice");
    assert.equal(answer.status, 503); assert.equal(answer.body.error?.message, "DELETION_NOT_CONFIGURED");
  });

  it("registers one request per account, returns the receipt again and shows its status", async () => {
    const { request, admin, app } = await setup();
    admin.add("alice");
    const first = await request("alice");
    assert.equal(first.status, 200);
    assert.deepEqual({ ...first.body, requestId: "x" }, { requestId: "x", status: "requested", decisionsRequired: true, contact: SUPPORT_CONTACT });
    assert.equal((await request("alice")).body.requestId, first.body.requestId);
    assert.equal((await call(app, "/account/deletion-status", { uid: "alice" })).body.requestId, first.body.requestId);
    assert.deepEqual((await call(app, "/account/deletion-status", { uid: "bob" })).body, { status: "none" });
  });

  it("while a request is pending nothing new is written: no purchase links, no Hotmart access", async () => {
    const { request, customer, premium, play, sql } = await setup();
    await customer();
    await request("alice");
    play.subscriptions.set("play-purchase-token-0002", subscription(accountTag("alice"), new Date(Date.now() + 9e9).toISOString()));
    const answer = await call(premium, "/premium/verify", { uid: "alice", body: { productId: "lumeo_premium", purchaseToken: "play-purchase-token-0002", kind: "subscription" } });
    assert.equal(answer.status, 412); assert.equal(answer.body.error?.message, "ACCOUNT_DELETION_PENDING");
    assert.equal((await call(premium, "/premium/entitlement", { uid: "alice" })).body.source, "play_subscription", "Hotmart is held by the e-mail guard; Play still answers");
    assert.equal((await sql.query("select 1 from premium.request_log where uid = 'alice' and action = 'entitlement'")).length, 1, "only the request before the deletion was logged");
  });
});

describe("account deletion: the operator's review and execution", () => {
  it("is closed without the secret, and closed entirely while no secret is configured", async () => {
    const { operator } = await setup();
    assert.equal((await call(operator, "/account-admin/inventory", { body: { uid: "alice" } })).status, 403);
    assert.equal((await call(operator, "/account-admin/inventory", { body: { uid: "alice" }, headers: { "x-lumeo-admin": "b".repeat(40) } })).status, 403);
    const closed = await setup({ adminSecret: "short" });
    assert.equal((await call(closed.operator, "/account-admin/inventory", { body: { uid: "alice" }, headers: { "x-lumeo-admin": "short" } })).status, 503);
  });

  it("the inventory gives counts and a digest, never the data or the purchase token", async () => {
    const { request, customer, asAdmin } = await setup();
    await customer(); await request("alice");
    const answer = await asAdmin("/inventory", { uid: "alice" });
    assert.deepEqual(answer.body.counts, { play_purchases: 1, premium_accounts: 1, hotmart_buyers: 1 });
    assert.match(String(answer.body.inventoryDigest), /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(answer.body).includes(TOKEN));
  });

  it("nothing is erased without approval, and an approval for other data is refused", async () => {
    const { request, customer, asAdmin, approval } = await setup();
    await customer(); await request("alice");
    assert.equal((await asAdmin("/execute", { uid: "alice" })).body.error?.message, "NOT_APPROVED");
    assert.equal((await asAdmin("/approve", { uid: "alice", approval: approval("0".repeat(64)) })).body.error?.message, "PRIVACY_DECISION_REQUIRED");
    const incomplete = approval(String((await asAdmin("/inventory", { uid: "alice" })).body.inventoryDigest));
    assert.equal((await asAdmin("/approve", { uid: "alice", approval: { ...incomplete, legalReviewCompleted: false } })).body.error?.message, "PRIVACY_DECISION_REQUIRED");
  });

  it("works before the rewards migrations are applied: their tables are simply not there yet", async () => {
    const { request, customer, asAdmin, approval, sql, admin } = await setup({ rewards: false });
    await customer();
    assert.equal((await sql.query<{ found: string | null }>("select to_regclass('premium.reward_tickets')::text as found"))[0]?.found, null);
    await request("alice");
    const digest = String((await asAdmin("/inventory", { uid: "alice" })).body.inventoryDigest);
    assert.equal((await asAdmin("/approve", { uid: "alice", approval: approval(digest, { play_purchases: ["product_id", "expires_at"] }) })).body.status, "approved");
    assert.equal((await asAdmin("/execute", { uid: "alice" })).body.status, "completed");
    assert.deepEqual(admin.deleted, ["alice"]);
  });

  it("executes what was approved: data, Firebase user, guards and only the retained fields", async () => {
    const { request, customer, asAdmin, approval, sql, admin, premium, play } = await setup();
    await customer();
    // The free plan's video records (supabase/migrations/202611210001_ad_rewards.sql) go with the account.
    await sql.query("insert into premium.reward_credits (uid, download_credits, link_credits) values ('alice', 5, 1)");
    await sql.query("insert into premium.reward_links (uid, link_key, state) values ('alice', $1, 'committed')", ["b".repeat(64)]);
    await sql.query("insert into premium.reward_tickets (ticket, uid, kind, expires_at) values ($1, 'alice', 'link', now())", ["c".repeat(64)]);
    await sql.query("insert into premium.reward_download_holds (hold_id, uid, expires_at) values ('hold-0001', 'alice', now())");
    await sql.query("insert into premium.reward_local_holds (hold_id, uid, paid, expires_at) values ('local:hold-0001', 'alice', true, now())");
    // ...and those of 202611230001 (audiobooks released, offline grants for device imports).
    await sql.query("insert into premium.reward_audio_chapters (uid, chapter_key, state, paid) values ('alice', $1, 'committed', false)", ["d".repeat(64)]);
    await sql.query("insert into premium.reward_local_grants (grant_id, uid, state, issued_at, use_by, redeem_by) values ($1, 'alice', 'issued', now(), now(), now())", ["e".repeat(64)]);
    await request("alice");
    const digest = String((await asAdmin("/inventory", { uid: "alice" })).body.inventoryDigest);
    assert.equal((await asAdmin("/approve", { uid: "alice", approval: approval(digest, { play_purchases: ["product_id", "expires_at"] }) })).body.status, "approved");
    const done = await asAdmin("/execute", { uid: "alice" });
    assert.equal(done.body.status, "completed");
    assert.deepEqual(admin.deleted, ["alice"]);
    for (const table of ["play_purchases", "accounts", "hotmart_buyers", "request_log", "reward_credits", "reward_links", "reward_tickets", "reward_download_holds", "reward_local_holds", "reward_audio_chapters", "reward_local_grants"]) assert.equal((await sql.query(`select 1 from premium.${table}`)).length, 0, table);
    const [kept] = await sql.query<{ fields: Record<string, unknown>; family: string }>("select fields, family from premium.privacy_retained_records");
    assert.deepEqual(Object.keys(kept!.fields).sort(), ["expires_at", "product_id"]); assert.equal(kept!.family, "play_purchases");
    const [receipt] = await sql.query<Record<string, unknown>>("select * from premium.account_deletions");
    assert.deepEqual([receipt!.uid, receipt!.email_hash, receipt!.approval, receipt!.status], [null, null, null, "completed"]);
    assert.equal((await sql.query<{ status: string }>("select status from premium.deletion_email_guards"))[0]?.status, "completed");
    // The deleted account's purchase never moves silently to another account.
    play.subscriptions.set(TOKEN, subscription(null, new Date(Date.now() + 9e9).toISOString()));
    const relink = await call(premium, "/premium/verify", { uid: "mallory", body: { productId: "lumeo_premium", purchaseToken: TOKEN, kind: "subscription" } });
    assert.equal(relink.body.error?.message, "DELETED_PURCHASE_REQUIRES_SUPPORT");
    assert.equal((await sql.query<{ token_hash: string }>("select token_hash from premium.deletion_purchase_guards"))[0]?.token_hash, hashToken(TOKEN));
    assert.equal((await asAdmin("/execute", { uid: "alice" })).body.status, "completed", "running it again changes nothing");
  });

  it("data changed after the review sends the request back to review instead of erasing it", async () => {
    const { request, customer, asAdmin, approval, sql, admin } = await setup();
    await customer(); await request("alice");
    const digest = String((await asAdmin("/inventory", { uid: "alice" })).body.inventoryDigest);
    await asAdmin("/approve", { uid: "alice", approval: approval(digest) });
    await sql.query("update premium.hotmart_buyers set purchases = '{}'::jsonb");
    assert.deepEqual((await asAdmin("/execute", { uid: "alice" })).body, { status: "needs_review", reason: "INVENTORY_CHANGED" });
    assert.equal((await sql.query("select 1 from premium.play_purchases")).length, 1);
    assert.equal(admin.deleted.length, 0);
  });

  it("a Firebase failure after the data is erased is resumed without touching the data again", async () => {
    const { request, customer, asAdmin, approval, sql, admin } = await setup();
    await customer(); await request("alice");
    await asAdmin("/approve", { uid: "alice", approval: approval(String((await asAdmin("/inventory", { uid: "alice" })).body.inventoryDigest)) });
    admin.failDelete = true;
    assert.equal((await asAdmin("/execute", { uid: "alice" })).body.error?.message, "FIREBASE_DELETE_FAILED_RETRY");
    assert.equal((await sql.query("select 1 from premium.play_purchases")).length, 0);
    assert.equal((await sql.query<{ stage: string }>("select stage from premium.account_deletions"))[0]?.stage, "data_deleted");
    admin.failDelete = false;
    assert.equal((await asAdmin("/execute", { uid: "alice" })).body.status, "completed");
    assert.deepEqual(admin.deleted, ["alice"]);
  });

  it("the web channel: a one-time code sent to the registered address, then the confirmed request", async () => {
    const { asAdmin, admin, sql } = await setup();
    admin.add("alice");
    const challenge = await asAdmin("/support-challenge", { uid: "alice" });
    const token = String(challenge.body.token);
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.equal((await sql.query<{ digest: string }>("select digest from premium.deletion_challenges"))[0]?.digest, createHash("sha256").update(token).digest("hex"), "only the digest is stored");
    const base = { uid: "alice", confirmation: "DELETE_ACCOUNT_AND_DATA", verificationReference: "case-1" };
    assert.equal((await asAdmin("/support-request", { ...base, proof: "f".repeat(64) })).body.error?.message, "INVALID_OR_EXPIRED_CONFIRMATION");
    assert.equal((await asAdmin("/support-request", { ...base, verificationReference: " ", proof: token })).body.error?.message, "INDEPENDENT_OWNERSHIP_VERIFICATION_REQUIRED");
    const accepted = await asAdmin("/support-request", { ...base, proof: token });
    assert.equal(accepted.body.status, "requested");
    assert.equal((await sql.query<{ source: string }>("select source from premium.account_deletions"))[0]?.source, "verified-support");
    assert.equal((await sql.query("select 1 from premium.deletion_challenges")).length, 0, "the code works once");
  });
});
