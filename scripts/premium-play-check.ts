// Read-only check of the Google Play side of Lumeo Premium, with the Edge Functions' own code:
// the service account gets a token, the subscription lumeo_premium and its base plan "annual" are
// read, and the two permissions the server needs are probed. Nothing is bought, changed or
// acknowledged. Prints statuses and plan settings only: no key, token or purchase data.
//
//   LUMEO_PLAY_KEY_FILE=/path/outside/the/repo/key.json npx tsx scripts/premium-play-check.ts
import { readFileSync } from "node:fs";
import { GoogleAccessToken, parseServiceAccount } from "../supabase/functions/_shared/googleServiceAccount.ts";
import { HttpPlayApi, PLAY_SCOPE, PlayError } from "../supabase/functions/_shared/play.ts";

const PACKAGE = "com.lumeo.reader", PRODUCT = "lumeo_premium", BASE_PLAN = "annual";
const file = process.env.LUMEO_PLAY_KEY_FILE;
if (!file) throw new Error("Set LUMEO_PLAY_KEY_FILE to the key's path (outside the repository).");
const key = parseServiceAccount(readFileSync(file, "utf8"));
if (!key) throw new Error("The file is not a service account key the functions accept.");
const token = new GoogleAccessToken(key, [PLAY_SCOPE]), play = new HttpPlayApi(PACKAGE, token);
const status = (error: unknown) => error instanceof PlayError ? `HTTP ${error.httpStatus}` : error instanceof Error ? error.message.replace(/[^A-Z0-9_ ]/g, "").slice(0, 60) : "unknown";

console.log(`conta: ${key.client_email}`);
console.log(`1. token OAuth da conta de serviço: ${await play.ready() ? "ok" : "RECUSADO"}`);

// The plan as configured in Play Console (Monetize > Subscriptions).
try {
  const response = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}/subscriptions/${PRODUCT}`, { headers: { authorization: `Bearer ${await token.get()}` } });
  if (!response.ok) console.log(`2. assinatura ${PRODUCT}: HTTP ${response.status}`);
  else {
    const product = await response.json() as { basePlans?: Array<{ basePlanId?: string; state?: string; autoRenewingBasePlanType?: { billingPeriodDuration?: string }; prepaidBasePlanType?: unknown; regionalConfigs?: unknown[] }> };
    console.log(`2. assinatura ${PRODUCT}: encontrada; planos: ${(product.basePlans ?? []).map(plan => `${plan.basePlanId} (${plan.state}, ${plan.autoRenewingBasePlanType ? `renova ${plan.autoRenewingBasePlanType.billingPeriodDuration}` : plan.prepaidBasePlanType ? "pré-pago" : "?"}, ${plan.regionalConfigs?.length ?? 0} regiões)`).join("; ") || "nenhum"}`);
    const annual = product.basePlans?.find(plan => plan.basePlanId === BASE_PLAN);
    console.log(`   plano ${BASE_PLAN}: ${!annual ? "NÃO EXISTE" : `${annual.state}; ${annual.autoRenewingBasePlanType?.billingPeriodDuration === "P1Y" ? "anual com renovação automática, como o app exige" : "DIFERENTE do que o app vende (P1Y com renovação)"}`}`);
  }
} catch (error) { console.log(`2. assinatura ${PRODUCT}: ${status(error)}`); }

// Google's own error text (a reason, never data) for the two permission probes.
async function probe(path: string): Promise<{ status: number; reason: string; body: Record<string, unknown> }> {
  const response = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}/${path}`, { headers: { authorization: `Bearer ${await token.get()}` } });
  const body = await response.json().catch(() => ({})) as Record<string, unknown> & { error?: { message?: string } };
  return { status: response.status, reason: String(body.error?.message ?? "").replace(/[\r\n]+/g, " ").slice(0, 160), body };
}

// "View financial data": what the daily job needs to see refunds (Play accepts at most 30 days back).
const voided = await probe(`purchases/voidedpurchases?startTime=${Date.now() - 29 * 86_400_000}&maxResults=10&type=1`);
console.log(`3. compras anuladas (29 dias): ${voided.status === 200 ? `ok, ${(voided.body.voidedPurchases as unknown[] | undefined)?.length ?? 0} encontradas` : `HTTP ${voided.status}: ${voided.reason}`}`);

// Reading a purchase: a made-up token must be refused as unknown (400/404/410), not for permissions (401/403).
const read = await probe("purchases/subscriptionsv2/tokens/lumeo-check-token-that-does-not-exist");
console.log(`4. leitura de assinaturas: ${[400, 404, 410].includes(read.status) ? `ok (HTTP ${read.status}: autorizado, token desconhecido)` : `HTTP ${read.status}: ${read.reason}`}`);
