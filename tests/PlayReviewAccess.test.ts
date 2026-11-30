import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PlayReviewAccess } from "../src/services/PlayReviewAccess";

const app = () => readFileSync("src/core/App.ts", "utf8");
const native = () => readFileSync("android/app/src/main/java/com/lumeo/reader/AccountPrivateData.java", "utf8");

describe("acesso temporário dos avaliadores da Google Play: desligado em produção", () => {
  it("nenhuma credencial entra, nem as antigas, e uma sessão antiga não é retomada", async () => {
    assert.equal(PlayReviewAccess.enabled, false);
    for (const [email, password] of [["teste123@gmail.com", "123456"], [" Teste123@Gmail.com ", "123456"], ["outra@gmail.com", "123456"], ["", ""]]) assert.equal(PlayReviewAccess.matches(email!, password!), false, `${email}/${password}`);
    assert.equal(await PlayReviewAccess.signIn("teste123@gmail.com", "123456"), null);
    assert.match(readFileSync("src/services/PlayReviewAccess.ts", "utf8"), /return this\.enabled && localStorage\.getItem\(SESSION_KEY\) === "1";/, "active depends on enabled");
  });

  it("uma conta real conectada sempre vale mais que a sessão de teste", () => {
    assert.match(app(), /if \(!state\.user && PlayReviewAccess\.active\) return PlayReviewAccess\.resume\(\);\n\s+if \(state\.user\) return state\.user;/);
    assert.match(native(), /if \(user == null && playReview\) return "account-" \+ PremiumOfferRules\.accountTag\("play-review"\);\n\s+if \(user == null\) throw new IllegalStateException\("SIGN_IN_REQUIRED"\);/);
  });

  it("sair encerra a sessão de teste sem chamar o Firebase; a exclusão de conta não aparece nela", () => {
    assert.match(app(), /if \(PlayReviewAccess\.active\) \{ await PlayReviewAccess\.end\(\); window\.location\.replace\("\/library"\); return; \}\n\s+if \(FirebaseAccount\.required\)/);
    assert.match(app(), /FirebaseAccount\.required && !PlayReviewAccess\.active \? async requestId =>/);
  });

  it("o nativo não concede nada: Premium e compras continuam exigindo uma conta real", () => {
    const billing = readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoBillingPlugin.java", "utf8");
    assert.doesNotMatch(billing, /PlayReview/);
    assert.match(readFileSync("android/app/src/main/java/com/lumeo/reader/PremiumOfferRules.java", "utf8"), /return uid != null && uid\.equals\(cachedUid\);/);
  });

  it("o botão do Google continua igual, e o acesso de teste só aparece se for religado", () => {
    const gate = readFileSync("src/views/AccountGateView.ts", "utf8");
    assert.match(gate, /this\.onSignedIn\(await FirebaseAccount\.signInWithGoogle\(\)\);/);
    assert.match(gate, /card\.append\(brand, title, copy, button, \.\.\.\(PlayReviewAccess\.enabled \? \[this\.reviewAccess\(\)\] : \[\]\), status, note\);/);
  });
});
