import assert from "node:assert/strict";
import { it } from "node:test";
import { accountTag, evaluateLifetime, evaluateSubscription, hashEmail, hotmartStatus, resolveEntitlement } from "../src/entitlement";

const now = Date.parse("2026-10-29T12:00:00Z");
const future = "2026-11-29T12:00:00Z", past = "2026-10-01T12:00:00Z";
const sub = (state: string, expiryTime: string, ack = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED") => ({ subscriptionState: state, acknowledgementState: ack, lineItems: [{ productId: "lumeo_premium", expiryTime }] });

it("assinatura ativa, em carência ou cancelada dentro do prazo dá Premium", () => {
  for (const state of ["SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "SUBSCRIPTION_STATE_CANCELED"]) {
    assert.equal(evaluateSubscription(sub(state, future), now).active, true, state);
  }
});

it("assinatura vencida, suspensa, pausada ou pendente não dá Premium", () => {
  assert.equal(evaluateSubscription(sub("SUBSCRIPTION_STATE_CANCELED", past), now).active, false);
  for (const state of ["SUBSCRIPTION_STATE_ON_HOLD", "SUBSCRIPTION_STATE_PAUSED", "SUBSCRIPTION_STATE_PENDING", "SUBSCRIPTION_STATE_EXPIRED"]) {
    assert.equal(evaluateSubscription(sub(state, future), now).active, false, state);
  }
});

it("só produtos do Lumeo contam e a confirmação é pedida quando falta", () => {
  assert.equal(evaluateSubscription({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", lineItems: [{ productId: "outro_app", expiryTime: future }] }, now).active, false);
  assert.equal(evaluateSubscription(sub("SUBSCRIPTION_STATE_ACTIVE", future, "ACKNOWLEDGEMENT_STATE_PENDING"), now).needsAck, true);
});

it("compra vitalícia vale quando paga; pendente ou cancelada não", () => {
  assert.deepEqual(evaluateLifetime({ purchaseState: 0, acknowledgementState: 0 }), { active: true, pending: false, needsAck: true, ownerTag: null });
  assert.equal(evaluateLifetime({ purchaseState: 2 }).active, false);
  assert.equal(evaluateLifetime({ purchaseState: 1 }).active, false);
});

it("vitalício e Hotmart valem sem prazo; assinatura só até expirar", () => {
  assert.equal(resolveEntitlement({ playLifetimes: { x: { productId: "lumeo_premium_lifetime", active: true } } }, now).source, "play_lifetime");
  assert.equal(resolveEntitlement({ hotmart: { active: true } }, now).premium, true);
  assert.equal(resolveEntitlement({ playSubscriptions: { x: { productId: "lumeo_premium", expiresAt: past, active: true, state: "SUBSCRIPTION_STATE_ACTIVE" } } }, now).premium, false);
  assert.equal(resolveEntitlement(undefined, now).premium, false);
});

it("uma assinatura antiga ou vencida nunca desliga a assinatura paga agora", () => {
  const record = { playSubscriptions: {
    antiga: { productId: "lumeo_premium", expiresAt: past, active: false, state: "SUBSCRIPTION_STATE_EXPIRED" },
    atual: { productId: "lumeo_premium", expiresAt: future, active: true, state: "SUBSCRIPTION_STATE_ACTIVE" },
  } };
  assert.deepEqual(resolveEntitlement(record, now), { premium: true, source: "play_subscription", expiresAt: future });
  // Revogar uma (reembolso) não toca nas outras.
  assert.equal(resolveEntitlement({ playSubscriptions: { ...record.playSubscriptions, atual: { ...record.playSubscriptions.atual, active: false } } }, now).premium, false);
});

it("eventos da Hotmart: aprovação libera, reembolso e chargeback revogam", () => {
  assert.equal(hotmartStatus("PURCHASE_APPROVED"), "approved");
  assert.equal(hotmartStatus("PURCHASE_REFUNDED"), "revoked");
  assert.equal(hotmartStatus("PURCHASE_CHARGEBACK"), "revoked");
  assert.equal(hotmartStatus("PURCHASE_DELAYED"), null);
});

it("a conta vai ao Play como identificador opaco; o e-mail só como hash, sem diferenciar maiúsculas", () => {
  assert.equal(accountTag("abc").length, 64); assert.notEqual(accountTag("abc"), "abc");
  assert.equal(hashEmail(" Pessoa@Email.com "), hashEmail("pessoa@email.com"));
});
