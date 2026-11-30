import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { AUDIO_OFFLINE_MIGRATION, MIGRATION, REWARDS_MIGRATION } from "./support/PremiumBackendHarness.ts";

/* supabase/manual/rewards_preflight_readonly.sql, the read-only check to paste in the SQL Editor before
 * publishing "rewards", on a real Postgres in memory: it runs, reads no rows and says which migrations are in. */
const PREFLIGHT = readFileSync("supabase/manual/rewards_preflight_readonly.sql", "utf8");
const dbs: PGlite[] = [];
after(async () => { for (const db of dbs) await db.close(); });
async function state(migrations: string[]) {
  const db = await PGlite.create(); dbs.push(db);
  for (const file of migrations) await db.exec(readFileSync(file, "utf8"));
  const [row] = (await db.query<{ rewards_preflight: string }>(PREFLIGHT)).rows;
  return JSON.parse(row!.rewards_preflight) as Record<string, unknown> & { reward_tables: Record<string, { rls: boolean; policies: number; anon_or_authenticated_grants: number }> | null };
}

it("diz quais migrações das recompensas estão aplicadas, sem ler nenhuma linha", async () => {
  assert.doesNotMatch(PREFLIGHT.replace(/--.*$/gm, ""), /\b(insert|update|delete|drop|alter|create|grant|revoke|truncate)\b/i, "read-only");
  const premiumOnly = await state([MIGRATION]);
  assert.deepEqual([premiumOnly.premium_schema, premiumOnly["202611210001_applied"], premiumOnly["202611230001_applied"], premiumOnly.reward_tables], [true, false, false, null]);
  const first = await state([MIGRATION, REWARDS_MIGRATION]);
  assert.deepEqual([first["202611210001_applied"], first["202611230001_applied"], first.audio_credits_column], [true, false, false]);
  const both = await state([MIGRATION, REWARDS_MIGRATION, AUDIO_OFFLINE_MIGRATION]);
  assert.deepEqual([both["202611230001_applied"], both.audio_credits_column], [true, true]);
  assert.match(String(both.ticket_kinds_check), /'audio'/);
  assert.equal(Object.keys(both.reward_tables!).length, 7);
  for (const [table, info] of Object.entries(both.reward_tables!)) assert.deepEqual([info.rls, info.policies, info.anon_or_authenticated_grants], [true, 0, 0], table);
});
