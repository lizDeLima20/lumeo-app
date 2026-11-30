import assert from "node:assert/strict";
import { it } from "node:test";
import { createHash } from "node:crypto";
import { DELETION_FAMILIES, inventoryDigest, requireRecentConfirmation, retainedFields, validateApproval, validateChallenge, type DeletionApproval, type DeletionItem } from "../src/accountDeletionPolicy";

const now = Date.parse("2026-10-31T12:00:00Z");
const auth = { uid: "owner", authTime: now / 1000, emailVerified: true };
it("exige identidade verificada, autenticação recente e confirmação explícita", () => {
  assert.doesNotThrow(() => requireRecentConfirmation(auth, "DELETE_ACCOUNT_AND_DATA", now));
  for (const value of [undefined, { ...auth, emailVerified: false }, { ...auth, authTime: NaN }, { ...auth, authTime: (now - 301_000) / 1000 }, { ...auth, authTime: (now + 60_000) / 1000 }])
    assert.throws(() => requireRecentConfirmation(value, "DELETE_ACCOUNT_AND_DATA", now));
  assert.throws(() => requireRecentConfirmation(auth, true, now), /CONFIRMATION_REQUIRED/);
});
const inventory: DeletionItem[] = [{ path: "playPurchases/p", family: "playPurchases", data: { uid: "owner", productId: "lumeo_premium", token: "secret", updatedAt: 1 } }];
const approval = (): DeletionApproval => ({ inventoryDigest: inventoryDigest(inventory), legalReviewCompleted: true, externalStoresReviewed: true, purchaseRightsDecision: "TEST ONLY: reviewed", guardBasis: "TEST ONLY: reviewed", guardReviewCondition: "TEST ONLY: condition", decisions: Object.fromEntries(DELETION_FAMILIES.map(family => [family, { action: "delete", basis: "TEST ONLY: reviewed", fields: [], reviewCondition: "" }])) as DeletionApproval["decisions"] });
it("o digest é estável apesar da ordem dos campos e detecta alterações", () => {
  assert.equal(inventoryDigest(inventory), inventoryDigest([{ ...inventory[0]!, data: { updatedAt: 1, token: "secret", productId: "lumeo_premium", uid: "owner" } }]));
  assert.notEqual(inventoryDigest(inventory), inventoryDigest([{ ...inventory[0]!, data: { uid: "other" } }]));
});
it("não aprova sem decisões de retenção, compras e sistemas externos", () => {
  const plan = approval(); assert.doesNotThrow(() => validateApproval(plan, plan.inventoryDigest));
  for (const broken of [{ ...plan, legalReviewCompleted: false }, { ...plan, externalStoresReviewed: false }, { ...plan, purchaseRightsDecision: "" }, { ...plan, guardBasis: "" }, { ...plan, decisions: {} }, { ...plan, inventoryDigest: "stale" }])
    assert.throws(() => validateApproval(broken as DeletionApproval, plan.inventoryDigest), /PRIVACY_DECISION_REQUIRED/);
});
it("retenção exige motivo e revisão e copia somente os campos aprovados", () => {
  const plan = approval(); plan.decisions.playPurchases = { action: "retain", basis: "TEST ONLY: lawful hold", reviewCondition: "TEST ONLY: hold resolved", fields: ["productId"] };
  validateApproval(plan, plan.inventoryDigest);
  assert.deepEqual(retainedFields(inventory[0]!, plan.decisions.playPurchases), { productId: "lumeo_premium" });
  plan.decisions.playPurchases.reviewCondition = "";
  assert.throws(() => validateApproval(plan, plan.inventoryDigest));
});
it("confirmação do suporte é vinculada à conta e expira sem guardar o segredo", () => {
  const proof = "a".repeat(64), challenge = { uid: "owner", digest: createHash("sha256").update(proof).digest("hex"), expiresAt: now + 1000 };
  assert.doesNotThrow(() => validateChallenge(challenge, "owner", proof, now));
  for (const run of [() => validateChallenge(challenge, "other", proof, now), () => validateChallenge(challenge, "owner", "b".repeat(64), now), () => validateChallenge(challenge, "owner", proof, now + 1000), () => validateChallenge(undefined, "owner", proof, now)]) assert.throws(run);
});
