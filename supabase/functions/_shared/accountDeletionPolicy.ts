import { createHash } from "node:crypto";

/**
 * The account deletion rules of functions/src/accountDeletionPolicy.ts, for the Supabase tables:
 * the same checks, with the families of data this backend keeps. Nothing is erased without an
 * approval that names, family by family, what is deleted and what is retained and why.
 */
export const DELETION_FAMILIES = ["play_purchases", "premium_accounts", "hotmart_buyers"] as const;
export type DeletionFamily = typeof DELETION_FAMILIES[number];
export interface DeletionItem { path: string; family: DeletionFamily; data: Record<string, unknown> }
export interface RetentionDecision { action: "delete" | "retain"; basis: string; reviewCondition: string; fields: string[] }
export interface DeletionApproval {
  inventoryDigest: string;
  legalReviewCompleted: boolean;
  externalStoresReviewed: boolean;
  purchaseRightsDecision: string;
  guardBasis: string;
  guardReviewCondition: string;
  decisions: Record<DeletionFamily, RetentionDecision>;
}
export function validateChallenge(challenge: { digest: string; uid: string; expiresAt: number } | undefined, uid: string, proof: string, now: number): void {
  if (!challenge || challenge.uid !== uid || challenge.expiresAt <= now || !/^[a-f0-9]{64}$/.test(proof)
    || createHash("sha256").update(proof).digest("hex") !== challenge.digest) throw new Error("INVALID_OR_EXPIRED_CONFIRMATION");
}
export function inventoryDigest(items: readonly DeletionItem[]): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(value))).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, canonical(child)]));
    return value;
  };
  return createHash("sha256").update(JSON.stringify(canonical([...items].sort((a, b) => a.path.localeCompare(b.path))))).digest("hex");
}
export function validateApproval(plan: DeletionApproval, digest: string): void {
  if (!plan || plan.inventoryDigest !== digest || plan.legalReviewCompleted !== true || plan.externalStoresReviewed !== true
    || !plan.purchaseRightsDecision?.trim() || !plan.guardBasis?.trim() || !plan.guardReviewCondition?.trim()) throw new Error("PRIVACY_DECISION_REQUIRED");
  for (const family of DELETION_FAMILIES) {
    const decision = plan.decisions?.[family];
    if (!decision || !["delete", "retain"].includes(decision.action) || !decision.basis?.trim()
      || !Array.isArray(decision.fields) || (decision.action === "retain" && (!decision.reviewCondition?.trim() || !decision.fields.length))) throw new Error("PRIVACY_DECISION_REQUIRED");
    if (decision.fields.some(field => !/^[A-Za-z][A-Za-z0-9_]*$/.test(field))) throw new Error("INVALID_RETENTION_FIELDS");
  }
}
export function retainedFields(item: DeletionItem, decision: RetentionDecision): Record<string, unknown> {
  if (decision.action === "delete") return {};
  return Object.fromEntries(decision.fields.filter(key => Object.hasOwn(item.data, key)).map(key => [key, item.data[key]]));
}
export function requireRecentConfirmation(auth: { uid: string; authTime: number; emailVerified: boolean } | undefined, confirmation: unknown, now: number): void {
  if (!auth?.uid || !auth.emailVerified) throw new Error("VERIFIED_ACCOUNT_REQUIRED");
  // Security validity of a confirmation, NOT a retention or fulfillment deadline.
  if (!Number.isFinite(auth.authTime) || auth.authTime * 1000 > now + 30_000 || now - auth.authTime * 1000 > 5 * 60_000) throw new Error("RECENT_LOGIN_REQUIRED");
  if (confirmation !== "DELETE_ACCOUNT_AND_DATA") throw new Error("CONFIRMATION_REQUIRED");
}
