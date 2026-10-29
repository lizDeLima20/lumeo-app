import { createHash } from "node:crypto";

/**
 * Lumeo Premium decisions, kept free of Firebase and network calls so they can be tested.
 * Nothing here trusts the app: every input comes from Google Play or Hotmart on the server.
 */

/** Product ids as created in Play Console (Monetize > Products). Change here and in the app. */
export const PRODUCTS = {
  /** One subscription; sold now with the base plan "annual" (any base plan of it counts). */
  subscriptions: ["lumeo_premium"] as readonly string[],
  /** One-time, non-consumable product: Premium for life (not on sale now; still honored). */
  lifetime: ["lumeo_premium_lifetime"] as readonly string[],
};

/** The opaque account tag the app sends to Play (obfuscatedAccountId) - never the uid itself. */
export function accountTag(uid: string): string {
  return createHash("sha256").update(`lumeo:${uid}`).digest("hex");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function hashEmail(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

/** Google Play Developer API: purchases.subscriptionsv2.get (fields used here). */
export interface PlaySubscription {
  subscriptionState?: string;
  acknowledgementState?: string;
  lineItems?: Array<{ productId?: string; expiryTime?: string }>;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
}

/** Google Play Developer API: purchases.products.get (fields used here). */
export interface PlayProductPurchase {
  purchaseState?: number; // 0 purchased, 1 canceled, 2 pending
  acknowledgementState?: number; // 0 pending, 1 acknowledged
  obfuscatedExternalAccountId?: string;
}

export interface SubscriptionVerdict { active: boolean; productId: string | null; expiresAt: string | null; needsAck: boolean; ownerTag: string | null; state: string; }
export interface LifetimeVerdict { active: boolean; needsAck: boolean; ownerTag: string | null; pending: boolean; }

/**
 * A subscription gives Premium while it is paid for: active, in grace period, or canceled (auto
 * renew off) but not yet past its expiry. On hold, paused, pending and expired give nothing.
 */
export function evaluateSubscription(purchase: PlaySubscription, now = Date.now()): SubscriptionVerdict {
  const state = purchase.subscriptionState ?? "SUBSCRIPTION_STATE_UNSPECIFIED";
  const items = (purchase.lineItems ?? []).filter(item => item.productId && PRODUCTS.subscriptions.includes(item.productId));
  const latest = items.map(item => ({ productId: item.productId!, expiry: Date.parse(item.expiryTime ?? "") }))
    .filter(item => Number.isFinite(item.expiry)).sort((a, b) => b.expiry - a.expiry)[0];
  const paidState = ["SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "SUBSCRIPTION_STATE_CANCELED"].includes(state);
  const active = Boolean(latest && paidState && latest.expiry > now);
  return {
    active, state, productId: latest?.productId ?? null, expiresAt: latest ? new Date(latest.expiry).toISOString() : null,
    needsAck: active && purchase.acknowledgementState === "ACKNOWLEDGEMENT_STATE_PENDING",
    ownerTag: purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null,
  };
}

/** A lifetime purchase counts once paid (purchaseState 0); pending and canceled do not. */
export function evaluateLifetime(purchase: PlayProductPurchase): LifetimeVerdict {
  const active = purchase.purchaseState === 0;
  return { active, pending: purchase.purchaseState === 2, needsAck: active && purchase.acknowledgementState === 0, ownerTag: purchase.obfuscatedExternalAccountId ?? null };
}

/** Hotmart webhook (v2) events that grant or remove the buyer's access. */
export function hotmartStatus(event: unknown): "approved" | "revoked" | null {
  switch (event) {
    case "PURCHASE_APPROVED": case "PURCHASE_COMPLETE": return "approved";
    case "PURCHASE_REFUNDED": case "PURCHASE_CHARGEBACK": case "PURCHASE_CANCELED": case "PURCHASE_PROTEST": return "revoked";
    default: return null;
  }
}

/** What is stored per user in entitlements/{uid}; each source is kept apart. */
export interface EntitlementRecord {
  playSubscription?: { productId: string | null; expiresAt: string | null; active: boolean; state: string; tokenHash: string };
  playLifetime?: { productId: string; active: boolean; tokenHash: string };
  hotmart?: { active: boolean };
}

export interface Entitlement { premium: boolean; source: "play_lifetime" | "hotmart" | "play_subscription" | null; expiresAt: string | null; }

/** Premium if any source is active; a lifetime source wins over a subscription that expires. */
export function resolveEntitlement(record: EntitlementRecord | undefined, now = Date.now()): Entitlement {
  if (record?.playLifetime?.active) return { premium: true, source: "play_lifetime", expiresAt: null };
  if (record?.hotmart?.active) return { premium: true, source: "hotmart", expiresAt: null };
  const subscription = record?.playSubscription;
  if (subscription?.active && subscription.expiresAt && Date.parse(subscription.expiresAt) > now) {
    return { premium: true, source: "play_subscription", expiresAt: subscription.expiresAt };
  }
  return { premium: false, source: null, expiresAt: null };
}
