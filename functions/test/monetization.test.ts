import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { it } from "node:test";
import { accountTag } from "../src/entitlement";
import { DOWNLOADS_PER_VIDEO, HOLD_MS, MONTHLY_LINK_LIMIT, adStatus, canEarn, checkTicket, commit, creditReward, monthOf, release, reserve, sweep, verifyRewardCallback, type AdCredits } from "../legacy/monetization";

const now = Date.parse("2026-10-30T12:00:00Z"), nextMonth = Date.parse("2026-11-01T00:00:00Z");
const held = (result: ReturnType<typeof reserve>) => { assert.equal(result.ok, true); return result.state; };

it("um vídeo libera 5 downloads; acabando, é preciso outro", () => {
  let state: AdCredits | undefined = creditReward(undefined, "download");
  assert.equal(state.downloadCredits, DOWNLOADS_PER_VIDEO);
  for (let i = 0; i < 5; i++) { state = held(reserve(state, "download", `d${i}`, now)); state = commit(state, `d${i}`, now); }
  assert.equal(state.downloadCredits, 0);
  const denied = reserve(state, "download", "d6", now);
  assert.deepEqual([denied.ok, denied.ok ? null : denied.reason], [false, "NO_CREDIT"]);
});

it("download que falha ou é cancelado devolve o crédito; repetir não dá crédito extra", () => {
  let state = held(reserve(creditReward(undefined, "download"), "download", "x", now));
  assert.equal(state.downloadCredits, 4);
  state = release(state, "x", now); assert.equal(state.downloadCredits, 5);
  state = release(state, "x", now); assert.equal(state.downloadCredits, 5, "liberar duas vezes não duplica");
});

it("a mesma reserva não consome duas vezes, e confirmar duas vezes não muda nada", () => {
  let state = held(reserve(creditReward(undefined, "download"), "download", "x", now));
  state = held(reserve(state, "download", "x", now)); assert.equal(state.downloadCredits, 4);
  state = commit(state, "x", now); state = commit(state, "x", now); assert.equal(state.downloadCredits, 4);
  state = release(state, "x", now); assert.equal(state.downloadCredits, 4, "o que já foi confirmado não volta");
});

it("fechar o app no meio não consome nem ganha: a reserva volta só depois do prazo", () => {
  const state = held(reserve(creditReward(undefined, "download"), "download", "x", now));
  assert.equal(sweep(state, now + HOLD_MS - 1).downloadCredits, 4);
  assert.equal(sweep(state, now + HOLD_MS).downloadCredits, 5);
});

it("cada link exige um vídeo", () => {
  const denied = reserve(undefined, "link", "l", now);
  assert.deepEqual([denied.ok, denied.ok ? null : denied.reason], [false, "NO_CREDIT"]);
  const state = held(reserve(creditReward(undefined, "link"), "link", "l", now));
  assert.equal(state.linkCredits, 0); assert.equal(state.months[monthOf(now)], 1);
  assert.equal(reserve(state, "link", "l2", now).ok, false);
});

it("6 links por mês, em limite único; no mês seguinte, renova", () => {
  let state: AdCredits | undefined;
  for (let i = 0; i < MONTHLY_LINK_LIMIT; i++) { state = creditReward(state, "link"); state = held(reserve(state, "link", `l${i}`, now)); state = commit(state, `l${i}`, now); }
  assert.equal(adStatus(state, now).linksLeft, 0);
  assert.equal(canEarn(sweep(state, now), "link", now), false, "nem oferece vídeo que não poderia ser usado");
  state = creditReward(state, "link");
  const denied = reserve(state, "link", "extra", now);
  assert.deepEqual([denied.ok, denied.ok ? null : denied.reason], [false, "LIMIT"]);
  assert.equal(adStatus(state, nextMonth).linksLeft, MONTHLY_LINK_LIMIT);
  assert.equal(reserve(state, "link", "extra", nextMonth).ok, true);
});

it("importação que falha devolve o link e o vídeo já assistido", () => {
  let state = held(reserve(creditReward(undefined, "link"), "link", "l", now));
  state = release(state, "l", now);
  assert.equal(state.linkCredits, 1); assert.equal(adStatus(state, now).linksUsed, 0);
  assert.equal(reserve(state, "link", "l2", now).ok, true, "tenta de novo sem novo vídeo");
});

it("não dá para acumular vídeos além do limite do mês", () => {
  let state: AdCredits | undefined;
  for (let i = 0; i < MONTHLY_LINK_LIMIT; i++) state = creditReward(state, "link");
  assert.equal(canEarn(sweep(state, now), "link", now), false);
  assert.equal(canEarn(sweep(state, now), "download", now), true, "downloads não têm limite mensal");
});

it("a recompensa só vale para a conta e o bilhete certos, uma vez", () => {
  const ticket = { uid: "a", kind: "download" as const, expiresAt: now + 1000, credited: false };
  assert.equal(checkTicket(ticket, accountTag, accountTag("a"), now), "OK");
  assert.equal(checkTicket(ticket, accountTag, accountTag("b"), now), "WRONG_ACCOUNT");
  assert.equal(checkTicket({ ...ticket, credited: true }, accountTag, accountTag("a"), now), "USED");
  assert.equal(checkTicket({ ...ticket, expiresAt: now }, accountTag, accountTag("a"), now), "EXPIRED");
  assert.equal(checkTicket(undefined, accountTag, accountTag("a"), now), "UNKNOWN");
});

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const otherKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
const keys = new Map([["1", publicKey.export({ type: "spki", format: "pem" }) as string]]);
const signed = (query: string, key = privateKey) => { const signer = createSign("SHA256"); signer.update(query); return `${query}&signature=${signer.sign(key).toString("base64url")}&key_id=1`; };
const query = "ad_network=5450213213286189855&ad_unit=4648493226&custom_data=ticket-1&reward_amount=1&reward_item=video&timestamp=1&transaction_id=tx-1&user_id=tag";

it("a confirmação do Google só vale com a assinatura dele", () => {
  assert.deepEqual(verifyRewardCallback(signed(query), keys), { transactionId: "tx-1", ticket: "ticket-1", userId: "tag", adUnit: "4648493226" });
  assert.equal(verifyRewardCallback(signed(query, otherKey), keys), null, "assinada por outra chave");
  assert.equal(verifyRewardCallback(signed(query).replace("custom_data=ticket-1", "custom_data=ticket-2"), keys), null, "alterada depois de assinada");
  assert.equal(verifyRewardCallback(query, keys), null, "sem assinatura");
  assert.equal(verifyRewardCallback(signed(query), new Map()), null, "chave desconhecida");
});
