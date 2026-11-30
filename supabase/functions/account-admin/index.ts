// POST /account-admin/inventory | /approve | /execute | /support-challenge | /support-request
// Operator only (x-lumeo-admin secret), through scripts/premium-account-deletion.mjs.
import { accountAdminHandler } from "../_shared/accountService.ts";
import { HttpFirebaseAdmin, IDENTITY_TOOLKIT_SCOPE } from "../_shared/firebaseAdmin.ts";
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { GoogleAccessToken, parseServiceAccount } from "../_shared/googleServiceAccount.ts";
import { env, postgresSql } from "../_shared/postgres.ts";

const projectId = env("FIREBASE_PROJECT_ID") || "lumeo-leitor", adminKey = parseServiceAccount(env("FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON"));
Deno.serve(accountAdminHandler({
  sql: postgresSql(env("SUPABASE_DB_URL")),
  auth: new FirebaseTokenVerifier(projectId),
  admin: adminKey ? new HttpFirebaseAdmin(projectId, new GoogleAccessToken(adminKey, [IDENTITY_TOOLKIT_SCOPE])) : null,
  adminToken: env("ACCOUNT_ADMIN_SECRET"),
}));
