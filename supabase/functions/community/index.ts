// POST /community/* (the app, signed in with Firebase): Comunidade Lumeo. See docs/COMMUNITY.md.
// NOT DEPLOYED. Deploy only with authorization, after the migration 202611290001_community.sql,
// with --no-verify-jwt (the sign-in is Firebase's, checked here, as in "premium" and "rewards").
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { communityHandler } from "../_shared/communityService.ts";
import { env, postgresSql } from "../_shared/postgres.ts";

const sql = postgresSql(env("SUPABASE_DB_URL")), auth = new FirebaseTokenVerifier(env("FIREBASE_PROJECT_ID") || "lumeo-leitor");
Deno.serve(communityHandler({ sql, auth }));
