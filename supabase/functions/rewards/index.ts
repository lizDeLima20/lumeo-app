// POST /rewards/status | /start | /confirm | /reserve | /commit | /release (the app, signed in with Firebase)
// GET  /rewards/ssv (AdMob's server-side verification callback, checked by Google's signature).
// See docs/REWARDS_BACKEND.md. Deployed with --no-verify-jwt: the sign-in is Firebase's, checked here.
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { GoogleAccessToken, parseServiceAccount } from "../_shared/googleServiceAccount.ts";
import { HttpPlayApi, PLAY_SCOPE } from "../_shared/play.ts";
import { env, postgresSql } from "../_shared/postgres.ts";
import { PremiumService } from "../_shared/premiumService.ts";
import { HttpRewardKeys, rewardsHandler } from "../_shared/rewardsService.ts";

const sql = postgresSql(env("SUPABASE_DB_URL")), auth = new FirebaseTokenVerifier(env("FIREBASE_PROJECT_ID") || "lumeo-leitor");
const playKey = parseServiceAccount(env("PLAY_SERVICE_ACCOUNT_JSON"));
// Premium is the Premium service's own answer, from the same tables and Google Play.
const premium = new PremiumService({
  sql, auth, cronSecret: env("PREMIUM_CRON_SECRET"),
  play: new HttpPlayApi(env("PLAY_PACKAGE_NAME") || "com.lumeo.reader", playKey ? new GoogleAccessToken(playKey, [PLAY_SCOPE]) : null),
});
Deno.serve(rewardsHandler({
  sql, auth, keys: new HttpRewardKeys(),
  premium: async user => (await premium.entitlement(user)).premium,
  adUnit: env("ADMOB_REWARDED_AD_UNIT"),
}));
