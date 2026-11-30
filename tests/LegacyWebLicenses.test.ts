import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { premiumHandler } from "../supabase/functions/_shared/premiumService.ts";
import { Clock, FakeAuth, FakePlay, call, database } from "./support/PremiumBackendHarness.ts";

/* Lumeo Web, step 2: the old site's paid licenses keep their rights on the unified Firebase account.
 * The manual script (NOT applied anywhere) runs here on a real Postgres (PGlite) with the real
 * Premium migration and stand-ins for the old site's tables (Supabase Auth users and licenses). */
const SCRIPT = "supabase/manual/legacy_web_licenses_to_premium.sql", ROLLBACK = "supabase/manual/legacy_web_licenses_rollback.sql";

async function world() {
  const sql = await database({ rewards: false });
  // The old site's tables, as 202609030001_initial_auth_devices.sql made them (only the columns read).
  await sql.query("create schema if not exists auth");
  await sql.query("create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz)");
  await sql.query("create type public.license_status as enum ('active', 'inactive')");
  await sql.query("create table public.licenses (id uuid primary key default gen_random_uuid(), user_id uuid not null unique references auth.users(id), status public.license_status not null default 'inactive', purchased_at timestamptz, created_at timestamptz not null default now())");
  const user = async (email: string, confirmed: boolean, status: "active" | "inactive") => {
    const [row] = await sql.query<{ id: string }>("insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), $1, $2) returning id", [email, confirmed ? new Date().toISOString() : null]);
    await sql.query("insert into public.licenses (user_id, status, purchased_at) values ($1, $2, now())", [row!.id, status]);
  };
  const clock = new Clock(), auth = new FakeAuth(clock);
  const premium = premiumHandler({ sql, play: new FakePlay(), auth, cronSecret: "c".repeat(40), now: clock.now, log: () => undefined });
  const entitlement = async (uid: string, email: string, verified = true) => {
    auth.users.set(uid, { email, emailVerified: verified });
    return (await call(premium, "/premium/entitlement", { uid })).body as { premium: boolean; source: string | null };
  };
  // One statement at a time (the scripts are plain: no ";" inside strings or bodies); the transaction lines are left to psql.
  const run = async (file: string) => {
    const code = readFileSync(file, "utf8").split("\n").filter(line => !line.trim().startsWith("--")).join("\n");
    for (const statement of code.split(/;\s*\n/).map(part => part.trim()).filter(part => part && !/^(begin|commit)$/i.test(part))) await sql.query(statement);
  };
  return { sql, user, entitlement, run };
}

describe("licenças antigas do site viram Premium no login unificado", () => {
  it("licença ativa e e-mail confirmado: Premium para o mesmo e-mail verificado no Firebase", async () => {
    const { user, entitlement, run } = await world();
    await user("  Ana@Example.com ", true, "active");
    await user("bia@example.com", true, "inactive");
    await user("caio@example.com", false, "active");
    assert.equal((await entitlement("firebase-ana", "ana@example.com")).premium, false, "antes do script: nada muda");
    await run(SCRIPT);
    assert.deepEqual(await entitlement("firebase-ana", "ana@example.com"), { ...(await entitlement("firebase-ana", "ana@example.com")), premium: true, source: "hotmart" });
    assert.equal((await entitlement("firebase-ana-2", "ana@example.com", false)).premium, false, "e-mail não verificado no Firebase: não");
    assert.equal((await entitlement("firebase-bia", "bia@example.com")).premium, false, "licença inativa: não");
    assert.equal((await entitlement("firebase-caio", "caio@example.com")).premium, false, "e-mail não confirmado no site antigo: não");
  });

  it("rodar de novo não duplica; compra Hotmart existente é preservada; o desfazer tira só o que foi posto", async () => {
    const { sql, user, entitlement, run } = await world();
    await user("ana@example.com", true, "active");
    await sql.query(`insert into premium.hotmart_buyers (email_hash, purchases) values (encode(sha256(convert_to('ana@example.com', 'UTF8')), 'hex'), '{"hotmart-1":{"productId":"p","status":"approved","event":"PURCHASE_APPROVED","at":1}}')`);
    await run(SCRIPT); await run(SCRIPT);
    const [row] = await sql.query<{ purchases: Record<string, unknown> }>("select purchases from premium.hotmart_buyers");
    assert.equal(Object.keys(row!.purchases).length, 2);
    await run(ROLLBACK);
    const [after] = await sql.query<{ purchases: Record<string, unknown> }>("select purchases from premium.hotmart_buyers");
    assert.deepEqual(Object.keys(after!.purchases), ["hotmart-1"]);
    assert.equal((await entitlement("firebase-ana", "ana@example.com")).premium, true, "a compra Hotmart real continua");
  });

  it("o script só lê o site antigo e só escreve na tabela de compradores", () => {
    const code = readFileSync(SCRIPT, "utf8").split("\n").filter(line => !line.trim().startsWith("--")).join("\n");
    assert.doesNotMatch(code, /^\s*(update|delete|drop|alter|truncate|create)\b/im, "nenhum comando que altere outra tabela");
    assert.equal((code.match(/\binsert into\b/gi) ?? []).length, 1);
    assert.match(code, /insert into premium\.hotmart_buyers/);
  });
});
