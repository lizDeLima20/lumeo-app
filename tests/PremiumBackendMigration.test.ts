import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

/*
 * The Premium migration on a copy of the Lumeo web database as it is in Supabase (profiles,
 * licenses, devices, catalog_sources, with Supabase's roles and an auth schema stand-in): it must
 * add the private "premium" schema and change nothing else, fail without leaving anything half
 * done, and be undone completely by supabase/manual/premium_rollback.sql.
 */
const MIGRATION = readFileSync("supabase/migrations/202611020001_premium_backend.sql", "utf8");
const ROLLBACK = readFileSync("supabase/manual/premium_rollback.sql", "utf8");
const PREFLIGHT = readFileSync("supabase/manual/premium_preflight_readonly.sql", "utf8");
const WEB = readdirSync("supabase/migrations").filter(name => name < "202611" && !/catalog_google_drive|catalog_drive_identity|catalog_source_filename|user_persistence|account_library_sync/.test(name)).sort();

async function webDatabase(): Promise<PGlite> {
  // The web's first migration creates pgcrypto, as Supabase has it.
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    -- Harsher than Supabase's own defaults: every new table and sequence, in any schema, granted to the API roles.
    alter default privileges grant all on tables to anon, authenticated, service_role;
    alter default privileges grant all on sequences to anon, authenticated, service_role;`);
  for (const name of WEB) await db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
  await db.exec(`
    insert into auth.users values ('00000000-0000-0000-0000-000000000001');
    insert into public.profiles (user_id, email) values ('00000000-0000-0000-0000-000000000001', 'web@example.com');
    insert into public.licenses (user_id, status) values ('00000000-0000-0000-0000-000000000001', 'active');`);
  return db;
}

/** Everything outside "premium": structure, permissions and the contents of every table. */
async function snapshot(db: PGlite): Promise<string> {
  const outside = "not in ('premium', 'pg_catalog', 'information_schema', 'pg_toast') and n.nspname !~ '^pg_temp'";
  const rows = async (sql: string) => JSON.stringify((await db.query(sql)).rows);
  const parts = [
    await rows(`select n.nspname, n.nspacl::text from pg_namespace n where n.nspname ${outside} order by 1`),
    await rows(`select table_schema, table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema not in ('premium', 'pg_catalog', 'information_schema') order by 1, 2, 3`),
    await rows(`select n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relacl::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname ${outside} order by 1, 2`),
    await rows(`select conname, pg_get_constraintdef(c.oid) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname ${outside} order by 1`),
    await rows(`select schemaname, tablename, policyname, cmd, qual from pg_policies where schemaname <> 'premium' order by 1, 2, 3`),
    await rows(`select n.nspname, p.proname, md5(p.prosrc), p.proacl::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname ${outside} order by 1, 2`),
    await rows(`select tgname from pg_trigger where not tgisinternal order by 1`),
    await rows(`select rolname, rolsuper, rolbypassrls from pg_roles order by 1`),
    await rows(`select defaclrole::regrole::text, defaclnamespace, defaclobjtype, defaclacl::text from pg_default_acl where defaclnamespace = 0 or defaclnamespace::regnamespace::text <> 'premium' order by 1, 2, 3`),
    await rows(`select extname, extversion from pg_extension order by 1`),
  ];
  for (const { table } of (await db.query<{ table: string }>(`select format('%I.%I', schemaname, tablename) as table from pg_tables where schemaname in ('public', 'auth') order by 1`)).rows)
    parts.push(table + await rows(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from ${table} t`));
  return parts.join("\n");
}

const apply = (db: PGlite, extra = "") => db.exec(`begin;\n${MIGRATION}\n${extra}\ncommit;`);

describe("Premium migration on the Lumeo web database", () => {
  it("adds only the private premium schema: the web's tables, rows, policies, functions and grants stay identical", async () => {
    const db = await webDatabase(), before = await snapshot(db);
    await apply(db);
    assert.equal(await snapshot(db), before);
    const tables = (await db.query<{ tablename: string; rowsecurity: boolean }>("select tablename, rowsecurity from pg_tables where schemaname = 'premium'")).rows;
    assert.equal(tables.length, 11);
    assert.ok(tables.every(table => table.rowsecurity), "RLS on every Premium table");
    assert.equal((await db.query("select 1 from pg_policies where schemaname = 'premium'")).rows.length, 0, "and no policy opens any of them");
    for (const role of ["anon", "authenticated", "service_role"]) {
      assert.equal((await db.query<{ ok: boolean }>(`select has_schema_privilege('${role}', 'premium', 'USAGE') as ok`)).rows[0]?.ok, false, `${role} cannot even see the schema`);
      const granted = (await db.query(`select table_name from information_schema.role_table_grants where table_schema = 'premium' and grantee = '${role}'`)).rows;
      assert.deepEqual(granted, [], `${role} has no table privilege, even with default grants for every new table`);
    }
    const settings = Object.fromEntries((await db.query<{ key: string; value: unknown }>("select key, value from premium.settings")).rows.map(row => [row.key, row.value]));
    assert.deepEqual(settings, { purchases_enabled: false, purchase_testers: [] }, "sales start closed");
    await db.close();
  });

  it("applied twice, or failing half way, it leaves nothing behind (one transaction)", async () => {
    const db = await webDatabase(), before = await snapshot(db);
    await assert.rejects(apply(db, "select 1 / 0;"));
    await db.exec("rollback").catch(() => undefined);
    assert.equal((await db.query("select to_regnamespace('premium') as schema")).rows[0]?.schema ?? null, null);
    assert.equal(await snapshot(db), before);
    await apply(db);
    const installed = await snapshot(db) + JSON.stringify((await db.query("select * from premium.settings order by key")).rows);
    await assert.rejects(apply(db), /schema premium already exists/);
    await db.exec("rollback").catch(() => undefined);
    assert.equal(await snapshot(db) + JSON.stringify((await db.query("select * from premium.settings order by key")).rows), installed);
    await db.close();
  });

  it("the rollback removes all of it and only it", async () => {
    const db = await webDatabase(), before = await snapshot(db);
    await apply(db);
    await db.exec("insert into premium.accounts (uid) values ('someone')");
    await db.exec(ROLLBACK);
    assert.equal((await db.query("select to_regnamespace('premium') as schema")).rows[0]?.schema ?? null, null);
    assert.equal(await snapshot(db), before);
    await db.close();
  });

  it("the preflight query only reads", async () => {
    const db = await webDatabase();
    await db.exec("begin read only");
    const [row] = (await db.query<{ preflight: string }>(PREFLIGHT)).rows;
    await db.exec("commit");
    const answer = JSON.parse(row!.preflight);
    assert.equal(answer.premium_schema_exists, false);
    assert.equal(answer.migration_history, null);
    assert.ok(answer.default_privileges.some((item: { schema: string }) => item.schema === "ALL"));
    await db.close();
  });

  it("the file itself reaches nothing but premium: no drop, grant, extension, function or other schema", () => {
    const code = MIGRATION.replace(/--.*$/gm, "");
    for (const target of code.matchAll(/\b(?:create\s+(?:unique\s+)?(?:table|index|schema|view|sequence|type)(?:\s+if\s+not\s+exists)?|insert\s+into|alter\s+table|update|delete\s+from|truncate)\s+([\w."]+)(?:\s+on\s+([\w."]+))?/gi)) {
      const name = target[2] ?? target[1]!;
      assert.ok(/^premium(\.|$)/.test(name) || /^\w+$/.test(name) && !target[0].toLowerCase().startsWith("create table"), `outside premium: ${target[0]}`);
    }
    assert.doesNotMatch(code, /\b(drop|grant|truncate)\b/i);
    assert.doesNotMatch(code, /\bcreate\s+(or\s+replace\s+)?(extension|function|trigger|policy|role|event)\b/i);
    assert.doesNotMatch(code, /\b(public|auth|storage|extensions|cron|net|vault)\./i);
  });
});
