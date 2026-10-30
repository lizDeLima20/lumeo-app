import assert from "node:assert/strict";
import { it } from "node:test";
import { accountTag, belongsToAnotherAccount, evaluateLifetime, evaluateSubscription, hashEmail, hotmartBuyerApproved, hotmartStatus, isNewerHotmartEvent, resolveEntitlement, shouldRecheckPlay } from "../src/entitlement";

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

it("o identificador da conta é o mesmo calculado no Android (PremiumOfferRules.accountTag)", () => {
  assert.equal(accountTag("abc"), "9fafee0391d27b32e67258405af1613900c671d486cbc9423e6bef1aaaf92188");
});

it("compra de outra conta nunca dá Premium; sem identificador vale o primeiro que verificar", () => {
  assert.equal(belongsToAnotherAccount(accountTag("outra"), "minha"), true);
  assert.equal(belongsToAnotherAccount(accountTag("minha"), "minha"), false);
  assert.equal(belongsToAnotherAccount(null, "minha"), false);
});

it("ciclo do plano anual: renovação, cancelamento, carência, retenção, expiração e revogação", () => {
  const verdict = (state: string, expiry = future) => evaluateSubscription(sub(state, expiry), now);
  assert.equal(verdict("SUBSCRIPTION_STATE_ACTIVE").active, true, "renovado");
  assert.equal(verdict("SUBSCRIPTION_STATE_CANCELED").active, true, "cancelado: segue até o fim do período pago");
  assert.equal(verdict("SUBSCRIPTION_STATE_CANCELED", past).active, false, "cancelado e vencido");
  assert.equal(verdict("SUBSCRIPTION_STATE_IN_GRACE_PERIOD").active, true, "carência");
  assert.equal(verdict("SUBSCRIPTION_STATE_ON_HOLD").active, false, "retenção");
  assert.equal(verdict("SUBSCRIPTION_STATE_EXPIRED").active, false, "expirado ou revogado");
  assert.equal(verdict("SUBSCRIPTION_STATE_PENDING").active, false, "pagamento pendente");
  assert.equal(verdict("SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED").active, false, "pagamento pendente cancelado");
  assert.equal(evaluateSubscription({}, now).active, false, "resposta vazia do Play não dá Premium");
  assert.equal(verdict("SUBSCRIPTION_STATE_PENDING").needsAck, false, "pendente não é confirmado");
});

it("Premium só existe com registro do servidor; a data é conferida mesmo com active verdadeiro", () => {
  assert.equal(resolveEntitlement({}, now).premium, false);
  assert.equal(resolveEntitlement({ playSubscriptions: { x: { productId: "lumeo_premium", expiresAt: null, active: true, state: "SUBSCRIPTION_STATE_ACTIVE" } } }, now).premium, false);
  assert.equal(resolveEntitlement({ playLifetimes: { x: { productId: "lumeo_premium_lifetime", active: false } } }, now).premium, false);
});

it("Hotmart: um reembolso ou boleto cancelado não tira o acesso de quem tem outra compra aprovada", () => {
  const order = (status: "approved" | "revoked", at = 1) => ({ productId: "p", status, event: "e", at });
  assert.equal(hotmartBuyerApproved(undefined), false);
  assert.equal(hotmartBuyerApproved({ purchases: { hq: order("approved"), livros: order("revoked") } }), true);
  assert.equal(hotmartBuyerApproved({ purchases: { hq: order("revoked") } }), false);
  assert.equal(isNewerHotmartEvent(undefined, 5), true);
  assert.equal(isNewerHotmartEvent(order("revoked", 10), 5), false, "aprovação atrasada não desfaz um reembolso mais novo");
  assert.equal(isNewerHotmartEvent(order("approved", 5), 10), true);
  assert.equal(isNewerHotmartEvent(order("approved", 5), 0), true, "evento sem data é aplicado");
});

it("reconsulta o Play: sempre sem Premium, uma vez por dia com Premium do Play, nunca para Hotmart", () => {
  const free = { premium: false, source: null, expiresAt: null }, play = { premium: true, source: "play_subscription", expiresAt: future } as const;
  const day = 86_400_000;
  assert.equal(shouldRecheckPlay(free, now, now), true);
  assert.equal(shouldRecheckPlay(play, now - 1000, now), false);
  assert.equal(shouldRecheckPlay(play, now - day, now), true);
  assert.equal(shouldRecheckPlay(play, undefined, now), true);
  assert.equal(shouldRecheckPlay({ premium: true, source: "hotmart", expiresAt: null }, undefined, now), false);
});
