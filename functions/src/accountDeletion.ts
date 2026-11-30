import { randomUUID, randomBytes } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore, type Transaction, type Query, type DocumentReference } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentUpdated } from "firebase-functions/v2/firestore";
import { accountTag, hashEmail, hashToken } from "./entitlement";
import { inventoryDigest, requireRecentConfirmation, retainedFields, validateApproval, validateChallenge, type DeletionApproval, type DeletionFamily, type DeletionItem } from "./accountDeletionPolicy";

const db = () => getFirestore();
export const deletionRef = (uid: string) => db().collection("accountDeletions").doc(accountTag(uid));
export const emailGuardRef = (emailHash: string) => db().collection("deletionEmailGuards").doc(emailHash);
const tokenGuardRef = (token: string) => db().collection("deletionPurchaseGuards").doc(hashToken(token));

/** Read within the SAME transaction as every write: a racing deletion retries and wins. */
export async function assertAccountWritable(transaction: Transaction, uid: string): Promise<void> {
  if ((await transaction.get(deletionRef(uid))).exists) throw new HttpsError("failed-precondition", "ACCOUNT_DELETION_PENDING");
}
export async function purchaseBlocked(transaction: Transaction, uid: string, token: string): Promise<boolean> {
  const [account, purchase] = await Promise.all([transaction.get(deletionRef(uid)), transaction.get(tokenGuardRef(token))]);
  return account.exists || purchase.exists;
}

export const requestAccountDeletion = onCall(async request => {
  const auth = request.auth;
  try { requireRecentConfirmation(auth ? { uid: auth.uid, authTime: Number(auth.token.auth_time), emailVerified: auth.token.email_verified === true } : undefined, request.data?.confirmation, Date.now()); }
  catch (error) { throw new HttpsError("failed-precondition", (error as Error).message); }
  const user = await getAuth().getUser(auth!.uid);
  if (user.disabled || !user.email || !user.emailVerified || (await getAuth().verifyIdToken(request.rawRequest.headers.authorization?.replace(/^Bearer /, "") ?? "", true)).uid !== user.uid) throw new HttpsError("unauthenticated", "VERIFIED_ACCOUNT_REQUIRED");
  return createDeletionRequest(user.uid, hashEmail(user.email!), "app");
});

/** Also used by the IAM operator after an independently confirmed web/support request. */
export async function createDeletionRequest(uid: string, emailHash: string, source: string, proof?: string) {
  return db().runTransaction(async transaction => {
    const ref = deletionRef(uid), previous = await transaction.get(ref);
    if (previous.exists) return publicReceipt(previous.data()!);
    const challenge = db().collection("deletionChallenges").doc(accountTag(uid));
    if (source === "verified-support") {
      const pending = (await transaction.get(challenge)).data() as { digest: string; uid: string; expiresAt: number; emailHash: string } | undefined;
      validateChallenge(pending, uid, proof ?? "", Date.now());
      if (pending?.emailHash !== emailHash) throw new Error("REGISTERED_EMAIL_CHANGED");
    }
    const receipt = { requestId: randomUUID(), status: "requested", requestedAt: FieldValue.serverTimestamp(), uid, emailHash, source, localCleanup: "not_confirmed", decisionsRequired: true };
    transaction.create(ref, receipt);
    // Stops delayed Hotmart events, including for a subsequently recreated Google login.
    transaction.set(emailGuardRef(receipt.emailHash), { requestId: receipt.requestId, status: "pending_review" });
    transaction.delete(challenge);
    return publicReceipt(receipt);
  });
}

/** IAM-only support channel: transmit the returned challenge ONLY to the verified Firebase
 * address, never to the person merely claiming it. No token is stored in plain text. */
export async function issueSupportChallenge(uid: string): Promise<{ token: string; expiresAt: number }> {
  const user = await getAuth().getUser(uid);
  if (!user.email || !user.emailVerified || user.disabled) throw new Error("VERIFIED_ACCOUNT_REQUIRED");
  const token = randomBytes(32).toString("hex"), expiresAt = Date.now() + 30 * 60_000;
  await db().collection("deletionChallenges").doc(accountTag(uid)).set({ uid, emailHash: hashEmail(user.email), digest: hashToken(token), expiresAt });
  return { token, expiresAt }; // security expiry, not a data retention period
}

const publicReceipt = (record: Record<string, unknown>) => ({ requestId: record.requestId, status: record.status, decisionsRequired: record.status === "requested", contact: "delima20k@gmail.com" });
export const accountDeletionStatus = onCall(async request => {
  if (!request.auth) throw new HttpsError("unauthenticated", "SIGN_IN_REQUIRED");
  const snapshot = await deletionRef(request.auth.uid).get();
  return snapshot.exists ? publicReceipt(snapshot.data()!) : { status: "none" };
});

/** Inventory every associated record, including nested data; no collection-wide deletes. */
export async function deletionInventory(uid: string, emailHash: string): Promise<DeletionItem[]> {
  const items = new Map<string, DeletionItem>();
  async function add(ref: DocumentReference, family: DeletionFamily): Promise<void> {
    if (items.has(ref.path)) return;
    const snapshot = await ref.get();
    if (snapshot.exists) items.set(ref.path, { path: ref.path, family, data: snapshot.data()! });
    if (items.size > 5000) throw new Error("LARGE_INVENTORY_REQUIRES_REVIEW");
    for (const collection of await ref.listCollections()) {
      // listDocuments includes non-existent parents with live subcollections.
      for (const child of await collection.listDocuments()) await add(child, family);
    }
  }
  async function query(source: Query, family: DeletionFamily): Promise<void> {
    let page = await source.limit(200).get();
    while (page.size) {
      for (const doc of page.docs) await add(doc.ref, family);
      page = await source.startAfter(page.docs[page.size - 1]).limit(200).get();
    }
  }
  await add(db().collection("entitlements").doc(uid), "entitlements");
  await add(db().collection("adCredits").doc(uid), "adCredits");
  await add(db().collection("hotmartBuyers").doc(emailHash), "hotmartBuyers");
  await query(db().collection("playPurchases").where("uid", "==", uid), "playPurchases");
  await query(db().collection("rewardTickets").where("uid", "==", uid), "rewardTickets");
  await query(db().collection("rewardTransactions").where("ownerTag", "==", accountTag(uid)), "rewardTransactions");
  for (const item of [...items.values()].filter(item => item.family === "rewardTickets" && item.path.split("/").length === 2))
    await query(db().collection("rewardTransactions").where("ticket", "==", item.path.split("/")[1]), "rewardTransactions");
  return [...items.values()].sort((a,b) => a.path.localeCompare(b.path));
}

/** Only an IAM-authorized operator prepares approval; app clients cannot write these documents.
 * At-least-once trigger: persisted work items and deterministic archives make retries safe. */
export const processAccountDeletion = onDocumentUpdated({ document: "accountDeletions/{tag}", region: "southamerica-east1", retry: true, timeoutSeconds: 540 }, async event => {
  if (event.data?.after.get("status") !== "approved") return;
  const ref = event.data.after.ref, lease = randomUUID();
  const job = await db().runTransaction(async transaction => {
    const snapshot = await transaction.get(ref), record = snapshot.data();
    if (!record || record.status === "completed" || record.status === "needs_review") return null;
    if (!["approved", "processing"].includes(record.status)) return null;
    if (record.leaseUntil > Date.now()) throw new Error("WORKER_LEASE_ACTIVE");
    transaction.update(ref, { status: "processing", lease, leaseUntil: Date.now() + 10 * 60_000 });
    return record;
  });
  if (!job) return;
  try {
    const approval = job.approval as DeletionApproval;
    try { validateApproval(approval, job.inventoryDigest); }
    catch { await ref.update({ status: "needs_review", leaseUntil: 0, reason: "PRIVACY_DECISION_REQUIRED" }); return; }
    const work = ref.collection("items");
    if (!job.inventoryPrepared || job.preparedDigest !== approval.inventoryDigest) {
      const inventory = await deletionInventory(job.uid, job.emailHash);
      if (inventoryDigest(inventory) !== approval.inventoryDigest) {
        await ref.update({ status: "needs_review", leaseUntil: 0, reason: "INVENTORY_CHANGED" }); return;
      }
      for (const item of inventory) await work.doc(hashToken(item.path)).set({ path: item.path, family: item.family, digest: inventoryDigest([item]), done: false });
      await ref.update({ inventoryPrepared: true, preparedDigest: approval.inventoryDigest });
    }
    const remaining = await work.where("done", "==", false).get();
    for (const step of remaining.docs) {
      await db().runTransaction(async transaction => {
        const state = await transaction.get(ref);
        if (state.get("lease") !== lease) throw new Error("WORKER_LEASE_LOST");
        const target = db().doc(step.get("path")), source = await transaction.get(target);
        const decision = approval.decisions[step.get("family") as DeletionFamily];
        if (source.exists) {
          const item: DeletionItem = { path: source.ref.path, family: step.get("family"), data: source.data()! };
          if (inventoryDigest([item]) !== step.get("digest")) throw new Error("INVENTORY_CHANGED_DURING_EXECUTION");
          if (item.family === "playPurchases" && typeof item.data.token === "string") transaction.set(tokenGuardRef(item.data.token), { requestId: job.requestId, basis: approval.guardBasis, reviewCondition: approval.guardReviewCondition });
          if (decision.action === "retain") transaction.set(db().collection("privacyRetainedRecords").doc(hashToken(`${job.requestId}:${item.path}`)), { fields: retainedFields(item, decision), family: item.family, requestId: job.requestId, basis: decision.basis, reviewCondition: decision.reviewCondition });
          transaction.delete(target);
        }
        transaction.update(step.ref, { done: true });
      });
    }
    // Refuse final Auth deletion if any new/orphaned association remains.
    if ((await deletionInventory(job.uid, job.emailHash)).length) throw new Error("RESIDUAL_DATA_REQUIRES_REVIEW");
    await db().collection("deletionChallenges").doc(accountTag(job.uid)).delete();
    await getAuth().revokeRefreshTokens(job.uid).catch(error => { if (error.code !== "auth/user-not-found") throw error; });
    await getAuth().deleteUser(job.uid).catch(error => { if (error.code !== "auth/user-not-found") throw error; });
    // Purge the UID, original digest and operator worklist; keep only the explicitly approved guard/receipt.
    for (const item of (await work.get()).docs) await item.ref.delete();
    await db().runTransaction(async transaction => {
      const state = await transaction.get(ref);
      if (state.get("lease") !== lease) throw new Error("WORKER_LEASE_LOST");
      transaction.set(ref, { requestId: job.requestId, status: "completed", completedAt: FieldValue.serverTimestamp(), basis: approval.guardBasis, reviewCondition: approval.guardReviewCondition });
      transaction.set(emailGuardRef(job.emailHash), { requestId: job.requestId, status: "completed", basis: approval.guardBasis, reviewCondition: approval.guardReviewCondition });
    });
  } catch (error) {
    if (error instanceof Error && ["INVENTORY_CHANGED_DURING_EXECUTION", "RESIDUAL_DATA_REQUIRES_REVIEW"].includes(error.message)) {
      await db().runTransaction(async transaction => { if ((await transaction.get(ref)).get("lease") === lease) transaction.update(ref, { status: "needs_review", leaseUntil: 0, reason: error.message }); }); return;
    }
    await db().runTransaction(async transaction => { if ((await transaction.get(ref)).get("lease") === lease) transaction.update(ref, { leaseUntil: 0, lastError: "PROCESSING_FAILED_RETRY_OR_OPERATOR_REVIEW" }); });
    throw error;
  }
});
