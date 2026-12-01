// POST /premium/health | /verify | /restore | /entitlement (the app, signed in with Firebase)
// POST /premium/cron (pg_cron, with the x-lumeo-cron secret). See docs/PREMIUM_BACKEND.md.
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { GoogleAccessToken, parseServiceAccount } from "../_shared/googleServiceAccount.ts";
import { HttpPlayApi, PLAY_SCOPE } from "../_shared/play.ts";
import { env, postgresSql } from "../_shared/postgres.ts";
import { premiumHandler } from "../_shared/premiumService.ts";
import { webOrigins, withCors } from "../_shared/cors.ts";

const playKey = parseServiceAccount(env("PLAY_SERVICE_ACCOUNT_JSON"));
// The Lumeo Web reads the Premium status from the browser (lumeoreader.com, the original site): CORS for
// those sites only. Android calls it natively, without an Origin: unchanged.
Deno.serve(withCors(premiumHandler({
  sql: postgresSql(env("SUPABASE_DB_URL")),
  auth: new FirebaseTokenVerifier(env("FIREBASE_PROJECT_ID") || "lumeo-leitor"),
  play: new HttpPlayApi(env("PLAY_PACKAGE_NAME") || "com.lumeo.reader", playKey ? new GoogleAccessToken(playKey, [PLAY_SCOPE]) : null),
  cronSecret: env("PREMIUM_CRON_SECRET"),
}), webOrigins(env("LUMEO_WEB_ORIGINS"))));
