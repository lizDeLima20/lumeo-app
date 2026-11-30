import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PremiumManager } from "../src/monetization/PremiumManager";

/* A tester bought the subscription and "Restaurar compras" said none was found: the server that
 * confirms purchases did not answer, and its silence was read as "no purchase". */
const billing = (restore: () => Promise<unknown>) => ({ restore, entitlement: async () => ({ premium: false }), cachedEntitlement: async () => ({ premium: false }) }) as never;

describe("restoring Premium", () => {
  it("without the server's answer, the state says it is not confirmed (offline), not free for sure", async () => {
    const manager = new PremiumManager(billing(async () => ({ premium: false, offline: true })));
    const state = await manager.restore();
    assert.equal(state.status, "free"); assert.equal(state.offline, true);
  });

  it("a confirmed purchase turns Premium on at once", async () => {
    const manager = new PremiumManager(billing(async () => ({ premium: true, source: "play_subscription", expiresAt: "2099-01-01T00:00:00Z" })));
    assert.equal((await manager.restore()).status, "premium");
  });

  it("the screen never says 'no purchase found' when nothing could be checked", () => {
    assert.match(readFileSync("src/views/PremiumView.ts", "utf8"), /state\.status === "premium" \? this\.t\("premium\.restored"\) : state\.offline \? this\.t\("premium\.restoreUnconfirmed"\) : this\.t\("premium\.nothingToRestore"\)/);
  });
});
