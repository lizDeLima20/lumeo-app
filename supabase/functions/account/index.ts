// POST /account/deletion | /deletion-status (the app, signed in with Firebase). See docs/PREMIUM_BACKEND.md.
import { accountHandler } from "../_shared/accountService.ts";
import { HttpFirebaseAdmin, IDENTITY_TOOLKIT_SCOPE } from "../_shared/firebaseAdmin.ts";
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { GoogleAccessToken, parseServiceAccount } from "../_shared/googleServiceAccount.ts";
import { env, postgresSql } from "../_shared/postgres.ts";

const projectId = env("FIREBASE_PROJECT_ID") || "lumeo-leitor", adminKey = parseServiceAccount(env("FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON"));
Deno.serve(accountHandler({
  sql: postgresSql(env("SUPABASE_DB_URL")),
  auth: new FirebaseTokenVerifier(projectId),
  admin: adminKey ? new HttpFirebaseAdmin(projectId, new GoogleAccessToken(adminKey, [IDENTITY_TOOLKIT_SCOPE])) : null,
  // Not used by these routes: the operator's actions live in account-admin.
  adminToken: "",
}));
