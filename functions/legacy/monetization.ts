// ARCHIVED - DO NOT DEPLOY: the former Firebase rules of the rewarded videos (5 downloads per video). See functions/legacy/README.md.
import { createVerify } from "node:crypto";

/**
 * The free plan's rules, per authenticated account: a rewarded video gives 5 book downloads, or one
 * Google Drive link (at most 6 links a month, shared by books, comics and audio). Nothing here calls
 * Firebase or the network, so every rule can be tested. Premium never reaches these rules.
 */
export type RewardKind = "download" | "link";
export const DOWNLOADS_PER_VIDEO = 5;
export const MONTHLY_LINK_LIMIT = 6;
/** A download or import that never reports back gives its credit back after this long. */
export const HOLD_MS = 2 * 60 * 60 * 1000;
export const TICKET_MS = 60 * 60 * 1000;

export interface UsageHold { kind: RewardKind; month: string | null; expiresAt: number }
export interface AdCredits {
  downloadCredits: number;
  linkCredits: number;
  /** Links spent per month ("2026-10"), holds included: a link in progress takes its place. */
  months: Record<string, number>;
  holds: Record<string, UsageHold>;
}
export const NO_CREDITS: AdCredits = { downloadCredits: 0, linkCredits: 0, months: {}, holds: {} };

export function monthOf(now: number): string { return new Date(now).toISOString().slice(0, 7); }

function copy(state: AdCredits | undefined): AdCredits {
  return { downloadCredits: state?.downloadCredits ?? 0, linkCredits: state?.linkCredits ?? 0, months: { ...state?.months }, holds: { ...state?.holds } };
}

function giveBack(state: AdCredits, id: string): void {
  const hold = state.holds[id]; if (!hold) return;
  if (hold.kind === "download") state.downloadCredits += 1;
  else {
    state.linkCredits += 1;
    if (hold.month && state.months[hold.month]) state.months[hold.month] = Math.max(0, state.months[hold.month]! - 1);
  }
  delete state.holds[id];
}

/** Holds nobody finished come back: closing the app in the middle costs nothing, and gains nothing. */
export function sweep(state: AdCredits | undefined, now: number): AdCredits {
  const next = copy(state);
  for (const [id, hold] of Object.entries(next.holds)) if (hold.expiresAt <= now) giveBack(next, id);
  return next;
}

export function creditReward(state: AdCredits | undefined, kind: RewardKind): AdCredits {
  const next = copy(state);
  if (kind === "download") next.downloadCredits += DOWNLOADS_PER_VIDEO; else next.linkCredits += 1;
  return next;
}

export function linksUsed(state: AdCredits, now: number): number { return state.months[monthOf(now)] ?? 0; }

/** A video for a link is only offered while one more link fits in this month. */
export function canEarn(state: AdCredits, kind: RewardKind, now: number): boolean {
  return kind === "download" || linksUsed(state, now) + state.linkCredits < MONTHLY_LINK_LIMIT;
}

export type ReserveResult = { ok: true; state: AdCredits } | { ok: false; state: AdCredits; reason: "NO_CREDIT" | "LIMIT" };

/** Takes one credit for a download or import about to start. The same id never takes two. */
export function reserve(state: AdCredits | undefined, kind: RewardKind, id: string, now: number): ReserveResult {
  const next = sweep(state, now);
  if (next.holds[id]) return { ok: true, state: next };
  if (kind === "download") {
    if (next.downloadCredits < 1) return { ok: false, state: next, reason: "NO_CREDIT" };
    next.downloadCredits -= 1;
    next.holds[id] = { kind, month: null, expiresAt: now + HOLD_MS };
    return { ok: true, state: next };
  }
  const month = monthOf(now);
  if ((next.months[month] ?? 0) >= MONTHLY_LINK_LIMIT) return { ok: false, state: next, reason: "LIMIT" };
  if (next.linkCredits < 1) return { ok: false, state: next, reason: "NO_CREDIT" };
  next.linkCredits -= 1;
  next.months[month] = (next.months[month] ?? 0) + 1;
  next.holds[id] = { kind, month, expiresAt: now + HOLD_MS };
  return { ok: true, state: next };
}

/** It worked: the credit is spent. Repeating it changes nothing. */
export function commit(state: AdCredits | undefined, id: string, now: number): AdCredits {
  const next = copy(state);
  delete next.holds[id];
  return sweep(next, now);
}

/** It failed or was canceled: the credit comes back. Repeating it changes nothing. */
export function release(state: AdCredits | undefined, id: string, now: number): AdCredits {
  const next = copy(state);
  giveBack(next, id);
  return sweep(next, now);
}

export function adStatus(state: AdCredits | undefined, now: number) {
  const current = sweep(state, now), used = linksUsed(current, now);
  return { premium: false, downloadCredits: current.downloadCredits, linkCredits: current.linkCredits, linksUsed: used, linkLimit: MONTHLY_LINK_LIMIT, linksLeft: Math.max(0, MONTHLY_LINK_LIMIT - used) };
}

export interface RewardTicket { uid: string; kind: RewardKind; expiresAt: number; credited: boolean }

export type TicketCheck = "OK" | "UNKNOWN" | "EXPIRED" | "USED" | "WRONG_ACCOUNT";
/** A video only counts for the account and purpose it was started for, once. */
export function checkTicket(ticket: RewardTicket | undefined, ownerTag: (uid: string) => string, userId: string, now: number): TicketCheck {
  if (!ticket) return "UNKNOWN";
  if (ticket.credited) return "USED";
  if (ticket.expiresAt <= now) return "EXPIRED";
  return ownerTag(ticket.uid) === userId ? "OK" : "WRONG_ACCOUNT";
}

/** AdMob's server-side verification callback: the fields used, after the signature is checked. */
export interface VerifiedReward { transactionId: string; ticket: string; userId: string; adUnit: string }

/**
 * Checks the signature Google puts on a rewarded video's callback (ECDSA over the query string,
 * up to and excluding "&signature="). Returns null when anything does not check out.
 */
export function verifyRewardCallback(rawQuery: string, keys: ReadonlyMap<string, string>): VerifiedReward | null {
  const at = rawQuery.indexOf("&signature="); if (at < 0) return null;
  const signed = rawQuery.slice(0, at), params = new URLSearchParams(rawQuery);
  const signature = params.get("signature"), keyId = params.get("key_id"), pem = keyId ? keys.get(keyId) : undefined;
  if (!signature || !pem) return null;
  try {
    const verifier = createVerify("SHA256"); verifier.update(signed);
    if (!verifier.verify(pem, Buffer.from(signature.replace(/-/g, "+").replace(/_/g, "/"), "base64"))) return null;
  } catch { return null; }
  const transactionId = params.get("transaction_id"), ticket = params.get("custom_data"), userId = params.get("user_id");
  if (!transactionId || !ticket || !userId) return null;
  return { transactionId, ticket, userId, adUnit: params.get("ad_unit") ?? "" };
}
