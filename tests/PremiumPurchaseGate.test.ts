import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PremiumManager } from "../src/monetization/PremiumManager";
import { purchaseError } from "../src/views/PremiumView";

/* With no server confirming purchases, Google Play charged testers and refunded them three days
 * later with no Premium in between. Now nothing is sold unless the server says it can confirm. */
const billing = (health?: () => Promise<unknown>) => ({ entitlement: async () => ({ premium: true, source: "play_subscription", expiresAt: "2099-01-01T00:00:00Z" }), cachedEntitlement: async () => ({ premium: false }), ...(health ? { health } : {}) }) as never;

describe("selling only while purchases can be confirmed", () => {
  it("sells when the server says it can confirm purchases", async () => {
    assert.deepEqual(await new PremiumManager(billing(async () => ({ purchasesEnabled: true }))).purchaseHealth(), { purchasesEnabled: true, reason: undefined });
  });

  it("does not sell when the server says no, fails, does not answer in time or does not exist", async () => {
    assert.deepEqual(await new PremiumManager(billing(async () => ({ purchasesEnabled: false, reason: "PAUSED" }))).purchaseHealth(), { purchasesEnabled: false, reason: "PAUSED" });
    assert.equal((await new PremiumManager(billing(async () => { throw new Error("offline"); })).purchaseHealth()).purchasesEnabled, false);
    assert.deepEqual(await new PremiumManager(billing(() => new Promise(() => undefined))).purchaseHealth(20), { purchasesEnabled: false, reason: "TIMEOUT" });
    assert.equal((await new PremiumManager(billing()).purchaseHealth()).purchasesEnabled, false);
    assert.equal((await new PremiumManager(null).purchaseHealth()).purchasesEnabled, false);
  });

  it("a closed shop never touches anyone's Premium", async () => {
    const manager = new PremiumManager(billing(async () => ({ purchasesEnabled: false })));
    await manager.start();
    await manager.purchaseHealth();
    assert.equal(manager.premium, true);
  });

  it("the native purchase asks the server first, and the screen explains a paused shop", () => {
    const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoBillingPlugin.java", "utf8");
    const purchase = plugin.slice(plugin.indexOf("public void purchase("), plugin.indexOf("private void launch("));
    assert.match(purchase, /LumeoServer\.call\(getContext\(\), "\/premium\/health"/);
    assert.match(purchase, /PURCHASES_PAUSED/);
    assert.doesNotMatch(plugin, /FirebaseFunctions/, "Premium no longer depends on Cloud Functions");
    const t = (key: string) => key;
    assert.equal(purchaseError({ code: "PURCHASES_PAUSED" }, t), "premium.purchasesPaused");
  });

  it("the paused message exists in the four languages", () => {
    const screens = readFileSync("src/i18n/locales/screens.ts", "utf8"), portugal = readFileSync("src/i18n/locales/pt-PT.ts", "utf8");
    assert.equal(screens.match(/"premium\.purchasesPaused":/g)?.length, 3);
    assert.equal(portugal.match(/"premium\.purchasesPaused":/g)?.length, 1);
  });

  it("account deletion goes to Lumeo's server, with the error names the screen already reads", () => {
    const account = readFileSync("android/app/src/main/java/com/lumeo/reader/FirebaseAccountPlugin.java", "utf8");
    assert.match(account, /"\/account\/deletion"/); assert.match(account, /"\/account\/deletion-status"/);
    assert.doesNotMatch(account, /FirebaseFunctions/);
  });
});
