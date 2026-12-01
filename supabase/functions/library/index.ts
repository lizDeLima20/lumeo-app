// POST /library/pull | /push | /claim-legacy (the app, signed in with Firebase): the account's
// library metadata in sync across Android and the Lumeo Web. See docs/LUMEO_WEB.md (step 2).
// NOT DEPLOYED. Deploy only with authorization, after 202612010001_library_sync.sql, with
// --no-verify-jwt (the sign-in is Firebase's, checked here, as in "premium" and "community").
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { libraryHandler } from "../_shared/librarySyncService.ts";
import { env, postgresSql } from "../_shared/postgres.ts";
import { webOrigins, withCors } from "../_shared/cors.ts";

const sql = postgresSql(env("SUPABASE_DB_URL")), auth = new FirebaseTokenVerifier(env("FIREBASE_PROJECT_ID") || "lumeo-leitor");
// The Lumeo Web (lumeoreader.com and the original site) calls it from the browser: CORS for those sites only.
Deno.serve(withCors(libraryHandler({ sql, auth }), webOrigins(env("LUMEO_WEB_ORIGINS"))));
