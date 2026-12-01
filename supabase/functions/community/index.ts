// POST /community/* (the app, signed in with Firebase) and GET /community/public/* (public pages):
// Comunidade Lumeo. See docs/COMMUNITY.md and docs/COMMUNITY_MODERATION.md.
// NOT DEPLOYED. Deploy only with authorization, after the community migrations, with
// --no-verify-jwt (the sign-in is Firebase's, checked here, as in "premium" and "rewards").
import { FirebaseTokenVerifier } from "../_shared/firebaseToken.ts";
import { communityHandler, type FileCheck } from "../_shared/communityService.ts";
import { env, postgresSql } from "../_shared/postgres.ts";
import { webOrigins, withCors } from "../_shared/cors.ts";

const sql = postgresSql(env("SUPABASE_DB_URL")), auth = new FirebaseTokenVerifier(env("FIREBASE_PROJECT_ID") || "lumeo-leitor");
// "Ler" checks that a published work's file is still the approved one: only with the server's own
// Drive API key (a secret of this function, never in the app). Without it, the 6-hourly re-check does it.
const driveKey = env("DRIVE_PUBLIC_API_KEY");
const checkFile: FileCheck | undefined = driveKey ? async (fileId, approved) => {
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=md5Checksum,version,trashed&supportsAllDrives=true&key=${encodeURIComponent(driveKey)}`).catch(() => null);
  if (!response) return "unknown";
  if (response.status === 404 || response.status === 403) return "gone";
  if (!response.ok) return "unknown";
  const meta = await response.json() as { md5Checksum?: string; version?: string; trashed?: boolean };
  if (meta.trashed) return "gone";
  return (approved.md5 && meta.md5Checksum !== approved.md5) || (approved.version && meta.version !== approved.version) ? "changed" : "same";
} : undefined;
// The Lumeo Web (lumeoreader.com and the original site) calls it from the browser: CORS for those sites only.
Deno.serve(withCors(communityHandler({ sql, auth, checkFile }), webOrigins(env("LUMEO_WEB_ORIGINS"))));
