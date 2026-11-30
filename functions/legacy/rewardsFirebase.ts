// ARCHIVED - DO NOT DEPLOY. Former Firebase Cloud Functions of the free plan's rewarded videos, moved
// out of functions/src/index.ts on 2026-11-23 (they were never deployed). Their rule is obsolete: 5
// downloads per video and a calendar-month link quota. The rules in force are the Supabase Edge Function
// "rewards" (supabase/functions/_shared/rewardsService.ts): 2 downloads per video, 10 links per rolling
// 30 days, 3 free audiobooks then 3 per video, alternating device imports. This file is not compiled
// (functions/tsconfig.json includes src/ only) and depends on helpers of functions/src/index.ts.

import {
  NO_CREDITS, TICKET_MS, adStatus, canEarn, checkTicket, commit, creditReward, release, reserve, sweep, verifyRewardCallback,
  type AdCredits, type RewardKind, type RewardTicket,
} from "./monetization";

// ---- The free plan: rewarded videos, download credits and the monthly limit of Drive links. ----

/** "ssv": a video counts only when Google's signed callback arrives. "sdk" trusts the app and exists
 *  only for Google's test ads, which send no callback; it must never be set in production. */
const REWARD_VERIFICATION = defineString("REWARD_VERIFICATION", { default: "ssv" });
/** The rewarded ad unit's number; empty accepts any unit of the account (AdMob's console tests). */
const REWARDED_AD_UNIT = defineString("REWARDED_AD_UNIT", { default: "4648493226" });
const REWARD_KEYS_URL = "https://www.gstatic.com/admob/reward/verifier-keys.json";

let rewardKeys: { keys: Map<string, string>; at: number } | null = null;
async function loadRewardKeys(refresh: boolean): Promise<Map<string, string>> {
  if (rewardKeys && !refresh && Date.now() - rewardKeys.at < 24 * 60 * 60 * 1000) return rewardKeys.keys;
  const response = await fetch(REWARD_KEYS_URL);
  const body = await response.json() as { keys?: Array<{ keyId: number | string; pem: string }> };
  rewardKeys = { keys: new Map((body.keys ?? []).map(key => [String(key.keyId), key.pem])), at: Date.now() };
  return rewardKeys.keys;
}

const creditsRef = (uid: string) => db().collection("adCredits").doc(uid);
const validKind = (value: unknown): RewardKind => {
  if (value !== "download" && value !== "link") throw new HttpsError("invalid-argument", "INVALID_KIND");
  return value;
};
const validId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[\w-]{8,64}$/.test(value)) throw new HttpsError("invalid-argument", "INVALID_ID");
  return value;
};

/** Premium (Play or Hotmart) is never asked for a video, and the server is what says so. */
async function isPremium(user: { uid: string; token: { email?: string; email_verified?: boolean } }): Promise<boolean> {
  await refreshHotmart(user.uid, user.token.email, user.token.email_verified === true);
  return (await entitlementOf(user.uid)).premium;
}

async function changeCredits<T>(uid: string, change: (state: AdCredits | undefined) => { state: AdCredits; result: T }): Promise<T> {
  const ref = creditsRef(uid);
  return db().runTransaction(async transaction => {
    await assertAccountWritable(transaction, uid);
    const { state, result } = change((await transaction.get(ref)).data() as AdCredits | undefined);
    transaction.set(ref, { ...state, updatedAt: FieldValue.serverTimestamp() });
    return result;
  });
}

const PREMIUM_STATUS = { premium: true } as const;

export const getAdStatus = onCall(async request => {
  const user = requireUser(request);
  if (await isPremium(user)) return PREMIUM_STATUS;
  return adStatus((await creditsRef(user.uid).get()).data() as AdCredits | undefined, Date.now());
});

/** A ticket ties the video about to play to this account and purpose; it goes through the ad. */
export const startReward = onCall(async request => {
  const user = requireUser(request), kind = validKind((request.data as { kind?: unknown } | null)?.kind);
  if (await isPremium(user)) return PREMIUM_STATUS;
  const now = Date.now(), credits = sweep((await creditsRef(user.uid).get()).data() as AdCredits | undefined, now);
  if (!canEarn(credits, kind, now)) throw new HttpsError("resource-exhausted", "LINK_LIMIT");
  const ticket = randomUUID();
  await db().runTransaction(async transaction => {
    await assertAccountWritable(transaction, user.uid);
    transaction.set(db().collection("rewardTickets").doc(ticket), { uid: user.uid, kind, expiresAt: now + TICKET_MS, credited: false } satisfies RewardTicket);
  });
  return { ticket, userTag: accountTag(user.uid) };
});

/** Asked after the SDK says the video was earned: has the signed confirmation arrived? */
export const confirmReward = onCall(async request => {
  const user = requireUser(request), id = validId((request.data as { ticket?: unknown } | null)?.ticket);
  const ref = db().collection("rewardTickets").doc(id);
  const credited = await db().runTransaction(async transaction => {
    await assertAccountWritable(transaction, user.uid);
    const ticket = (await transaction.get(ref)).data() as RewardTicket | undefined;
    if (!ticket || ticket.uid !== user.uid) throw new HttpsError("not-found", "UNKNOWN_TICKET");
    if (ticket.credited) return true;
    if (REWARD_VERIFICATION.value() !== "sdk" || ticket.expiresAt <= Date.now()) return false;
    const credits = creditsRef(user.uid), current = (await transaction.get(credits)).data() as AdCredits | undefined;
    transaction.set(credits, { ...creditReward(current, ticket.kind), updatedAt: FieldValue.serverTimestamp() });
    transaction.update(ref, { credited: true });
    return true;
  });
  return { credited };
});

/** Google's callback when a video is completed. Signed by Google, and counted once per transaction. */
export const admobRewardCallback = onRequest(async (request, response) => {
  const raw = request.originalUrl.split("?")[1] ?? "";
  let verified = verifyRewardCallback(raw, await loadRewardKeys(false));
  if (!verified) verified = verifyRewardCallback(raw, await loadRewardKeys(true)); // keys rotate
  if (!verified) { logger.warn("REWARD_BAD_SIGNATURE"); response.status(403).end(); return; }
  const unit = REWARDED_AD_UNIT.value();
  if (unit && !verified.adUnit.endsWith(unit)) { logger.warn("REWARD_WRONG_UNIT"); response.status(200).end(); return; }
  const { transactionId, ticket: ticketId, userId } = verified;
  const ticketRef = db().collection("rewardTickets").doc(ticketId), seenRef = db().collection("rewardTransactions").doc(transactionId);
  const outcome = await db().runTransaction(async transaction => {
    if ((await transaction.get(seenRef)).exists) return "DUPLICATE";
    const ticket = (await transaction.get(ticketRef)).data() as RewardTicket | undefined;
    const check = checkTicket(ticket, accountTag, userId, Date.now());
    if (check !== "OK" || !ticket) return check;
    try { await assertAccountWritable(transaction, ticket.uid); } catch { return "ACCOUNT_DELETION_PENDING"; }
    const credits = creditsRef(ticket.uid), current = (await transaction.get(credits)).data() as AdCredits | undefined;
    transaction.set(credits, { ...creditReward(current, ticket.kind), updatedAt: FieldValue.serverTimestamp() });
    transaction.update(ticketRef, { credited: true });
    transaction.set(seenRef, { ticket: ticketId, ownerTag: accountTag(ticket.uid), at: FieldValue.serverTimestamp() });
    return "OK";
  });
  logger.info("REWARD_CALLBACK", { outcome });
  // 200 in every case with a valid signature: repeating it would not change the answer.
  response.status(200).end();
});

export const reserveUsage = onCall(async request => {
  const user = requireUser(request), data = (request.data ?? {}) as { kind?: unknown; id?: unknown };
  const kind = validKind(data.kind), id = validId(data.id);
  if (await isPremium(user)) return PREMIUM_STATUS;
  const now = Date.now();
  return changeCredits(user.uid, current => {
    const outcome = reserve(current ?? NO_CREDITS, kind, id, now);
    return { state: outcome.state, result: { ...adStatus(outcome.state, now), ok: outcome.ok, reason: outcome.ok ? null : outcome.reason } };
  });
});

export const commitUsage = onCall(async request => {
  const user = requireUser(request), id = validId((request.data as { id?: unknown } | null)?.id), now = Date.now();
  return changeCredits(user.uid, current => { const state = commit(current, id, now); return { state, result: adStatus(state, now) }; });
});

export const releaseUsage = onCall(async request => {
  const user = requireUser(request), id = validId((request.data as { id?: unknown } | null)?.id), now = Date.now();
  return changeCredits(user.uid, current => { const state = release(current, id, now); return { state, result: adStatus(state, now) }; });
});

