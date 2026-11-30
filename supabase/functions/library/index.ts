// POST /library/pull | /push | /claim-legacy (the app, signed in with Firebase): the account's
// library metadata in sync across Android and the Lumeo Web. See docs/LUMEO_WEB.md (step 2).
// NOT DEPLOYED. Deploy only with authorization, after 202612010001_library_sync.sql, with
// --no-verify-jwt (the sign-in is Firebase's, checked here, as in "premium" and "community").
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { libraryHandler } from "../_shared/librarySyncService.ts";
import { env, postgresSql } from "../_shared/postgres.ts";

const sql = postgresSql(env("SUPABASE_DB_URL")), auth = new FirebaseTokenVerifier(env("FIREBASE_PROJECT_ID") || "lumeo-leitor");
Deno.serve(libraryHandler({ sql, auth }));
