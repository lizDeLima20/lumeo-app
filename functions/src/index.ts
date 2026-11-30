import { timingSafeEqual } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { onMessagePublished } from "firebase-functions/v2/pubsub";
import { defineSecret, defineString } from "firebase-functions/params";
import { logger } from "firebase-functions";
import { GoogleAuth } from "google-auth-library";
import { randomUUID } from "node:crypto";
import { assertAccountWritable, purchaseBlocked, emailGuardRef } from "./accountDeletion";
export { requestAccountDeletion, accountDeletionStatus, processAccountDeletion } from "./accountDeletion";
import {
  PRODUCTS, accountTag, belongsToAnotherAccount, evaluateLifetime, evaluateSubscription, hashEmail, hashToken, hotmartBuyerApproved, hotmartStatus, isNewerHotmartEvent, resolveEntitlement, shouldRecheckPlay,
  type EntitlementRecord, type HotmartBuyer, type HotmartPurchase, type PlayProductPurchase, type PlaySubscription,
} from "./entitlement";

/**
 * Lumeo Premium on the existing Firebase project (lumeo-leitor). The app never decides Premium:
 * these functions read Google Play (Developer API) and Hotmart, and write entitlements/{uid},
 * which Firestore rules let only its owner read and nobody but the server write.
 *
 * Access to the Play Developer API uses the functions' own service account, invited in Play
 * Console; no key file exists in this project.
 */
initializeApp();
setGlobalOptions({ region: "southamerica-east1", maxInstances: 10 });

const PACKAGE_NAME = defineString("PLAY_PACKAGE_NAME", { default: "com.lumeo.reader" });
const RTDN_TOPIC = "play-billing";
/** Hotmart product ids that give Lumeo Premium, comma separated (other products are ignored). */
const HOTMART_PRODUCT_IDS = defineString("HOTMART_PRODUCT_IDS", { default: "" });
const HOTMART_HOTTOK = defineSecret("HOTMART_HOTTOK");

const db = () => getFirestore();
const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/androidpublisher"] });
const playApi = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

async function play<T>(path: string, method: "GET" | "POST" = "GET"): Promise<T> {
  const client = await auth.getClient();
  const response = await client.request<T>({ url: `${playApi}/${encodeURIComponent(PACKAGE_NAME.value())}/${path}`, method });
  return response.data;
}
const getSubscription = (token: string) => play<PlaySubscription>(`purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`);
const getLifetime = (productId: string, token: string) => play<PlayProductPurchase>(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`);
const ackSubscription = (productId: string, token: string) => play(`purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, "POST");
const ackLifetime = (productId: string, token: string) => play(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, "POST");

type Kind = "subscription" | "lifetime";
interface PurchaseLink { uid: string; kind: Kind; productId: string; token: string; updatedAt: FirebaseFirestore.FieldValue }

/** A purchase token belongs to the first account that verified it; never to two. Called only
 *  after Play confirmed this account owns it, so nobody can claim someone else's token. */
async function linkToken(uid: string, kind: Kind, productId: string, token: string): Promise<void> {
  const ref = db().collection("playPurchases").doc(hashToken(token));
  await db().runTransaction(async transaction => {
    await assertAccountWritable(transaction, uid);
    if (await purchaseBlocked(transaction, uid, token)) throw new HttpsError("failed-precondition", "DELETED_PURCHASE_REQUIRES_SUPPORT");
    const current = await transaction.get(ref);
    if (current.exists && current.get("uid") !== uid) throw new HttpsError("permission-denied", "PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT");
    transaction.set(ref, { uid, kind, productId, token, updatedAt: FieldValue.serverTimestamp() } satisfies PurchaseLink, { merge: true });
  });
}

/** One purchase as Play reports it now, refused when Play says it belongs to another account. */
async function readPurchase(uid: string, kind: Kind, productId: string, token: string) {
  if (kind === "subscription") {
    const verdict = evaluateSubscription(await getSubscription(token));
    if (belongsToAnotherAccount(verdict.ownerTag, uid)) throw new HttpsError("permission-denied", "PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT");
    return { kind, verdict } as const;
  }
  const verdict = evaluateLifetime(await getLifetime(productId, token));
  if (belongsToAnotherAccount(verdict.ownerTag, uid)) throw new HttpsError("permission-denied", "PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT");
  return { kind, verdict } as const;
}

/** Acknowledges if still needed and stores this purchase's verdict under its own token hash. */
async function storePurchase(uid: string, productId: string, token: string, read: Awaited<ReturnType<typeof readPurchase>>): Promise<void> {
  const ref = db().collection("entitlements").doc(uid), tokenHash = hashToken(token);
  if (read.kind === "subscription") {
    const verdict = read.verdict;
    if (verdict.needsAck && verdict.productId) await ackSubscription(verdict.productId, token);
    await db().runTransaction(async transaction => {
      if (await purchaseBlocked(transaction, uid, token)) return;
      transaction.set(ref, { playSubscriptions: { [tokenHash]: { productId: verdict.productId, expiresAt: verdict.expiresAt, active: verdict.active, state: verdict.state } }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
  } else {
    if (read.verdict.needsAck) await ackLifetime(productId, token);
    await db().runTransaction(async transaction => {
      if (await purchaseBlocked(transaction, uid, token)) return;
      transaction.set(ref, { playLifetimes: { [tokenHash]: { productId, active: read.verdict.active } }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
  }
}

/** Re-reads a purchase already linked to `uid` (notifications, renewals) and stores it. */
async function refreshPurchase(uid: string, kind: Kind, productId: string, token: string): Promise<void> {
  await storePurchase(uid, productId, token, await readPurchase(uid, kind, productId, token));
}

/** Hotmart buyers keep Premium on the Lumeo account with the same, verified e-mail. */
async function refreshHotmart(uid: string, email: string | undefined, verified: boolean): Promise<void> {
  if (!email || !verified) return;
  const buyer = await db().collection("hotmartBuyers").doc(hashEmail(email)).get();
  await db().runTransaction(async transaction => {
    await assertAccountWritable(transaction, uid);
    const blocked = (await transaction.get(emailGuardRef(hashEmail(email)))).exists;
    transaction.set(db().collection("entitlements").doc(uid), { hotmart: { active: !blocked && hotmartBuyerApproved(buyer.data() as HotmartBuyer | undefined) }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}

async function entitlementOf(uid: string) {
  const record = (await db().collection("entitlements").doc(uid).get()).data() as EntitlementRecord | undefined;
  return resolveEntitlement(record);
}

function requireUser(request: { auth?: { uid: string; token: { email?: string; email_verified?: boolean } } }) {
  if (!request.auth) throw new HttpsError("unauthenticated", "SIGN_IN_REQUIRED");
  return request.auth;
}

/** Called by the app right after a purchase (and on restore): verify, acknowledge, grant. */
export const verifyPlayPurchase = onCall({ enforceAppCheck: false }, async request => {
  const user = requireUser(request);
  const { productId, purchaseToken, kind } = (request.data ?? {}) as { productId?: unknown; purchaseToken?: unknown; kind?: unknown };
  if (typeof purchaseToken !== "string" || purchaseToken.length < 10 || purchaseToken.length > 4096) throw new HttpsError("invalid-argument", "INVALID_TOKEN");
  if (kind !== "subscription" && kind !== "lifetime") throw new HttpsError("invalid-argument", "INVALID_KIND");
  const known = kind === "subscription" ? PRODUCTS.subscriptions : PRODUCTS.lifetime;
  if (typeof productId !== "string" || !known.includes(productId)) throw new HttpsError("invalid-argument", "UNKNOWN_PRODUCT");
  try {
    // Play first: only the account Play confirms as the buyer may link the token.
    const read = await readPurchase(user.uid, kind, productId, purchaseToken);
    await linkToken(user.uid, kind, productId, purchaseToken);
    await storePurchase(user.uid, productId, purchaseToken, read);
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logger.error("PLAY_VERIFY_FAILED", { kind, productId, reason: error instanceof Error ? error.message : "unknown" });
    throw new HttpsError("unavailable", "PLAY_VERIFY_FAILED");
  }
  return entitlementOf(user.uid);
});

/** The app's Premium state, asked at start and after restoring purchases. */
export const getEntitlement = onCall(async request => {
  const user = requireUser(request);
  await refreshHotmart(user.uid, user.token.email, user.token.email_verified === true);
  const ref = db().collection("entitlements").doc(user.uid);
  const record = (await ref.get()).data() as EntitlementRecord | undefined;
  // Notifications can be missed, so Play is asked again; if Play is unreachable the stored answer
  // stands, and nobody loses Premium to an outage.
  if (shouldRecheckPlay(resolveEntitlement(record), record?.playCheckedAt?.toMillis())) {
    const links = await db().collection("playPurchases").where("uid", "==", user.uid).limit(10).get();
    for (const link of links.docs) await refreshPurchase(user.uid, link.get("kind") as Kind, link.get("productId"), link.get("token")).catch(error => logger.warn("PLAY_REFRESH_FAILED", { reason: error instanceof Error ? error.message : "unknown" }));
    if (!links.empty) await db().runTransaction(async transaction => { await assertAccountWritable(transaction, user.uid); transaction.set(ref, { playCheckedAt: FieldValue.serverTimestamp() }, { merge: true }); });
  }
  return entitlementOf(user.uid);
});

/** Real-time developer notifications from Play (Pub/Sub topic "play-billing"): renewals,
 *  cancellations, expirations, refunds and revocations reach the owner's entitlement. */
export const playBillingNotifications = onMessagePublished(RTDN_TOPIC, async event => {
  const message = event.data.message.json as {
    packageName?: string; testNotification?: unknown;
    subscriptionNotification?: { purchaseToken?: string };
    oneTimeProductNotification?: { purchaseToken?: string; sku?: string };
    voidedPurchaseNotification?: { purchaseToken?: string; productType?: number };
  };
  if (message.testNotification) { logger.info("RTDN_TEST_NOTIFICATION"); return; }
  if (message.packageName && message.packageName !== PACKAGE_NAME.value()) return;
  const token = message.subscriptionNotification?.purchaseToken ?? message.oneTimeProductNotification?.purchaseToken ?? message.voidedPurchaseNotification?.purchaseToken;
  if (!token) return;
  const link = await db().collection("playPurchases").doc(hashToken(token)).get();
  if (!link.exists) { logger.info("RTDN_UNKNOWN_TOKEN"); return; } // the app verifies it when the user opens it
  const uid = link.get("uid") as string, kind = link.get("kind") as Kind, productId = link.get("productId") as string;
  if (message.voidedPurchaseNotification) {
    // Refunded or charged back: this purchase (and only this one) stops giving Premium at once.
    const field = `${kind === "subscription" ? "playSubscriptions" : "playLifetimes"}.${hashToken(token)}.active`;
    await db().runTransaction(async transaction => {
      if (await purchaseBlocked(transaction, uid, token)) return;
      const target = db().collection("entitlements").doc(uid);
      if ((await transaction.get(target)).exists) transaction.update(target, { [field]: false, updatedAt: FieldValue.serverTimestamp() });
    });
    logger.info("RTDN_VOIDED", { kind });
    return;
  }
  await refreshPurchase(uid, kind, productId, token);
});

/** Hotmart purchase webhook (v2). Stores only a hash of the buyer's e-mail and the status. */
export const hotmartWebhook = onRequest({ secrets: [HOTMART_HOTTOK] }, async (request, response) => {
  if (request.method !== "POST") { response.status(405).end(); return; }
  const sent = Buffer.from(String(request.get("X-HOTMART-HOTTOK") ?? request.body?.hottok ?? ""));
  const expected = Buffer.from(HOTMART_HOTTOK.value());
  if (!expected.length || sent.length !== expected.length || !timingSafeEqual(sent, expected)) { response.status(401).end(); return; }
  const body = request.body as { event?: string; creation_date?: number; data?: { buyer?: { email?: string }; product?: { id?: number | string }; purchase?: { transaction?: string } } };
  const allowed = HOTMART_PRODUCT_IDS.value().split(",").map(value => value.trim()).filter(Boolean);
  const productId = String(body.data?.product?.id ?? "");
  const status = hotmartStatus(body.event), email = body.data?.buyer?.email;
  if (!status || !email || !allowed.includes(productId)) { response.status(200).json({ ignored: true }); return; }
  // Kept per order (the product, for an event without one), so one refund cannot undo another purchase.
  const orderId = String(body.data?.purchase?.transaction ?? productId), at = Number(body.creation_date) || 0;
  const ref = db().collection("hotmartBuyers").doc(hashEmail(email));
  await db().runTransaction(async transaction => {
    if ((await transaction.get(emailGuardRef(hashEmail(email)))).exists) return;
    const buyer = (await transaction.get(ref)).data() as HotmartBuyer | undefined;
    if (!isNewerHotmartEvent(buyer?.purchases?.[orderId], at)) return;
    const purchase: HotmartPurchase = { productId, status, event: String(body.event), at };
    transaction.set(ref, { purchases: { [orderId]: purchase }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
  logger.info("HOTMART_EVENT", { status });
  response.status(200).json({ ok: true });
});

// The free plan's rewarded videos are NOT served from Firebase. They live in the Supabase Edge Function
// "rewards" (supabase/functions/_shared/rewardsService.ts). The former Firebase version - never deployed,
// with an old rule of 5 downloads per video - is kept for reference only in functions/legacy/, outside
// src/, so `firebase deploy` can never publish it.
