// Runs the actual compiled backend handlers against a transactional in-memory adapter.
// This is not a substitute for Firebase Emulator/IAM/Eventarc integration testing.
import assert from "node:assert/strict";
import { before, beforeEach, it, mock } from "node:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let backend, policy, tags, functions, data, authUsers, deleted, failDelete;
const clone = value => value === undefined ? undefined : structuredClone(value);
class Snapshot {
  constructor(ref) { this.ref = ref; this.id = ref.id; this.value = clone(data.get(ref.path)); this.exists = this.value !== undefined; }
  data() { return clone(this.value); }
  get(key) { return this.value?.[key]; }
}
class Ref {
  constructor(path) { this.path = path; this.id = path.split("/").at(-1); }
  collection(name) { return new Query(`${this.path}/${name}`); }
  async get() { return new Snapshot(this); }
  async set(value, options) { data.set(this.path, options?.merge ? { ...data.get(this.path), ...clone(value) } : clone(value)); }
  async update(value) { if (!data.has(this.path)) throw new Error("NOT_FOUND"); await this.set(value, { merge: true }); }
  async delete() { data.delete(this.path); }
  async listCollections() { const depth = this.path.split("/").length; return [...new Set([...data.keys()].filter(path => path.startsWith(this.path + "/")).map(path => path.split("/").slice(0, depth + 1).join("/")))].map(path => new Query(path)); }
}
class Query {
  constructor(path, conditions = [], count = Infinity, after = "") { Object.assign(this, { path, conditions, count, after }); }
  doc(id) { return new Ref(`${this.path}/${id}`); }
  where(field, op, value) { assert.equal(op, "=="); return new Query(this.path, [...this.conditions, [field, value]], this.count, this.after); }
  limit(count) { return new Query(this.path, this.conditions, count, this.after); }
  startAfter(snapshot) { return new Query(this.path, this.conditions, this.count, snapshot.ref.path); }
  async listDocuments() { const depth = this.path.split("/").length + 1; return [...new Set([...data.keys()].filter(path => path.startsWith(this.path + "/")).map(path => path.split("/").slice(0, depth).join("/")))].map(path => new Ref(path)); }
  async get() {
    const depth = this.path.split("/").length + 1;
    const docs = [...data.keys()].filter(path => path.startsWith(this.path + "/") && path.split("/").length === depth && path > this.after)
      .sort().map(path => new Snapshot(new Ref(path))).filter(doc => this.conditions.every(([key, value]) => doc.get(key) === value)).slice(0, this.count);
    return { docs, size: docs.length, empty: !docs.length };
  }
}
let transactionTail = Promise.resolve();
const database = {
  collection: path => new Query(path), doc: path => new Ref(path),
  async runTransaction(work) {
    const previous = transactionTail; let release;
    transactionTail = new Promise(resolve => { release = resolve; }); await previous;
    const writes = []; let writing = false;
    const tx = {
      async get(ref) { if (writing) throw new Error("READ_AFTER_WRITE"); return ref.get(); },
      set(ref, value, options) { writing = true; writes.push(() => ref.set(value, options)); },
      create(ref, value) { writing = true; writes.push(async () => { assert.ok(!data.has(ref.path)); await ref.set(value); }); },
      update(ref, value) { writing = true; writes.push(() => ref.update(value)); },
      delete(ref) { writing = true; writes.push(() => ref.delete()); },
    };
    try { const result = await work(tx); for (const write of writes) await write(); return result; }
    finally { release(); }
  },
};
before(async () => {
  mock.method(require("firebase-admin/firestore"), "getFirestore", () => database);
  mock.method(require("firebase-admin/auth"), "getAuth", () => ({
    async getUser(uid) { const user = authUsers.get(uid); if (!user) throw Object.assign(new Error("missing"), { code: "auth/user-not-found" }); return user; },
    async verifyIdToken() { return { uid: "owner" }; },
    async revokeRefreshTokens() {},
    async deleteUser(uid) { if (failDelete) { failDelete = false; throw new Error("TEMPORARY_AUTH_FAILURE"); } deleted.push(uid); authUsers.delete(uid); },
  }));
  backend = require("../lib/accountDeletion.js"); policy = require("../lib/accountDeletionPolicy.js"); tags = require("../lib/entitlement.js");
  process.env.GCLOUD_PROJECT = "demo-lumeo-deletion-tests";
  mock.method(require("google-auth-library").GoogleAuth.prototype, "getClient", async () => ({ request: async () => ({ data: { subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED", lineItems: [{ productId: "lumeo_premium", expiryTime: "2099-01-01T00:00:00Z" }] } }) }));
  mock.method(globalThis, "fetch", async () => ({ json: async () => ({ keys: [] }) }));
  mock.method(require("../lib/monetization.js"), "verifyRewardCallback", () => ({ ticket: "t", userId: tags.accountTag("owner"), transactionId: "late-reward", adUnit: "4648493226" }));
  process.env.HOTMART_HOTTOK = "unit-test-not-a-real-secret"; process.env.HOTMART_PRODUCT_IDS = "test-product";
  functions = require("../lib/index.js");
});
beforeEach(() => {
  data = new Map(); authUsers = new Map([["owner", { uid: "owner", email: "owner@example.test", emailVerified: true }], ["other", { uid: "other", email: "other@example.test", emailVerified: true }]]);
  deleted = []; failDelete = false;
});
const seed = () => {
  data.set("entitlements/owner", { premium: true }); data.set("entitlements/other", { premium: true });
  data.set("playPurchases/a", { uid: "owner", token: "purchase-a", productId: "lumeo_premium", kind: "subscription" });
  data.set("playPurchases/b", { uid: "other", token: "purchase-b" });
  data.set(`hotmartBuyers/${tags.hashEmail("owner@example.test")}`, { purchases: { a: { status: "approved" } } });
  data.set("adCredits/owner", { credits: 1 }); data.set("rewardTickets/t", { uid: "owner", kind: "download", expiresAt: Date.now() + 60_000, credited: false });
  data.set("rewardTransactions/r", { ticket: "t" });
  data.set("rewardTransactions/no-ticket", { ownerTag: tags.accountTag("owner") });
  data.set("adCredits/owner/missing-parent/p/subcollection/leaf", { history: 1 });
};
const request = () => backend.createDeletionRequest("owner", tags.hashEmail("owner@example.test"), "app");
async function approve() {
  const inventory = await backend.deletionInventory("owner", tags.hashEmail("owner@example.test"));
  const digest = policy.inventoryDigest(inventory), ref = backend.deletionRef("owner");
  const approval = { inventoryDigest: digest, legalReviewCompleted: true, externalStoresReviewed: true, purchaseRightsDecision: "TEST REVIEW", guardBasis: "TEST REVIEW", guardReviewCondition: "TEST CONDITION", decisions: Object.fromEntries(policy.DELETION_FAMILIES.map(family => [family, { action: "delete", basis: "TEST REVIEW", fields: [], reviewCondition: "" }])) };
  await ref.update({ approval, inventoryDigest: digest, status: "approved" });
  return { ref, approval, event: { data: { after: await ref.get() } } };
}
it("não aceita pedido sem autenticação nem apaga por e-mail informado", async () => {
  await assert.rejects(backend.requestAccountDeletion.run({ data: { email: "owner@example.test", confirmation: "DELETE_ACCOUNT_AND_DATA" } }));
  await assert.rejects(backend.createDeletionRequest("owner", tags.hashEmail("owner@example.test"), "verified-support", "a".repeat(64)));
  assert.equal(data.size, 0); assert.equal(authUsers.size, 2);
});
it("o callable autentica token e confirmação recente da mesma conta", async () => {
  const valid = { auth: { uid: "owner", token: { auth_time: Date.now() / 1000, email_verified: true } }, data: { confirmation: "DELETE_ACCOUNT_AND_DATA" }, rawRequest: { headers: { authorization: "Bearer simulated-token" } } };
  const result = await backend.requestAccountDeletion.run(valid); assert.equal(result.status, "requested");
  await assert.rejects(backend.requestAccountDeletion.run({ ...valid, auth: { ...valid.auth, token: { ...valid.auth.token, auth_time: (Date.now() - 301_000) / 1000 } } }), /RECENT_LOGIN_REQUIRED/);
  assert.equal(authUsers.size, 2);
});
it("pedido idempotente não executa exclusão antes da revisão e bloqueia novos writers", async () => {
  seed(); const first = await request(), second = await request(); assert.equal(first.requestId, second.requestId);
  assert.equal(first.status, "requested"); assert.equal(authUsers.size, 2);
  await assert.rejects(database.runTransaction(tx => backend.assertAccountWritable(tx, "owner")), /ACCOUNT_DELETION_PENDING/);
  await database.runTransaction(tx => backend.assertAccountWritable(tx, "other"));
});
it("executa inventário completo, inclusive órfãos, sem tocar a outra conta", async () => {
  seed(); await request(); const job = await approve();
  await backend.processAccountDeletion.run(job.event);
  assert.equal((await job.ref.get()).get("status"), "completed"); assert.deepEqual(deleted, ["owner"]);
  assert.equal(data.get("entitlements/other").premium, true); assert.equal(data.get("playPurchases/b").uid, "other"); assert.ok(authUsers.has("other"));
  assert.equal((await backend.deletionInventory("owner", tags.hashEmail("owner@example.test"))).length, 0);
  assert.ok(!JSON.stringify([...data.values()]).includes('"uid":"owner"'));
  await database.runTransaction(async tx => assert.equal(await backend.purchaseBlocked(tx, "new-owner", "purchase-a"), true));
});
it("inventário alterado e aprovação incompleta interrompem antes da exclusão", async () => {
  seed(); await request(); const job = await approve(); data.set("adCredits/owner", { changed: true });
  await backend.processAccountDeletion.run(job.event); assert.equal((await job.ref.get()).get("status"), "needs_review"); assert.deepEqual(deleted, []);
  await job.ref.update({ status: "approved", approval: {} }); await backend.processAccountDeletion.run({ data: { after: await job.ref.get() } });
  assert.equal((await job.ref.get()).get("status"), "needs_review"); assert.ok(data.has("playPurchases/a"));
});
it("falha depois da limpeza retoma sem perder arquivo legal retido", async () => {
  seed(); await request(); const job = await approve();
  job.approval.decisions.playPurchases = { action: "retain", basis: "TEST HOLD", reviewCondition: "TEST HOLD RESOLVED", fields: ["productId"] };
  await job.ref.update({ approval: job.approval }); failDelete = true;
  await assert.rejects(backend.processAccountDeletion.run(job.event), /TEMPORARY_AUTH_FAILURE/);
  assert.equal((await job.ref.get()).get("status"), "processing"); assert.ok(authUsers.has("owner"));
  await backend.processAccountDeletion.run(job.event);
  const archive = [...data.entries()].filter(([path]) => path.startsWith("privacyRetainedRecords/"));
  assert.equal(archive.length, 1); assert.deepEqual(archive[0][1].fields, { productId: "lumeo_premium" });
  assert.equal((await job.ref.get()).get("status"), "completed");
});
it("suporte confirma um segredo de uso único vinculado ao endereço registrado", async () => {
  const challenge = await backend.issueSupportChallenge("owner");
  await assert.rejects(backend.createDeletionRequest("owner", tags.hashEmail("owner@example.test"), "verified-support", "b".repeat(64)));
  assert.ok(!JSON.stringify([...data.values()]).includes(challenge.token));
  const receipt = await backend.createDeletionRequest("owner", tags.hashEmail("owner@example.test"), "verified-support", challenge.token);
  assert.equal(receipt.status, "requested"); assert.ok(!data.has(`deletionChallenges/${tags.accountTag("owner")}`));
  assert.equal((await backend.createDeletionRequest("owner", tags.hashEmail("owner@example.test"), "verified-support", challenge.token)).requestId, receipt.requestId);
});
it("webhooks reais de Hotmart, Play e AdMob não recriam dados de pedido bloqueado", async () => {
  seed(); await request();
  const original = clone([...data.entries()]);
  const response = { status() { return this; }, json() { return this; }, end() {} };
  await functions.hotmartWebhook({ method: "POST", get: () => "unit-test-not-a-real-secret", body: { event: "PURCHASE_APPROVED", creation_date: Date.now(), data: { buyer: { email: "owner@example.test" }, product: { id: "test-product" }, purchase: { transaction: "late-order" } } } }, response);
  await functions.playBillingNotifications.run({ data: { message: { json: { packageName: "com.lumeo.reader", subscriptionNotification: { purchaseToken: "purchase-a" } } } } });
  await functions.admobRewardCallback({ originalUrl: "/?test=simulated" }, response);
  assert.deepEqual([...data.entries()], original);
});
