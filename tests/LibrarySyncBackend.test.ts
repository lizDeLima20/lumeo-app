import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { ACCOUNT_DATA_ERASES } from "../supabase/functions/_shared/accountService.ts";
import { eraseLibrary, libraryHandler, PULL_LIMIT, REQUESTS_PER_MINUTE } from "../supabase/functions/_shared/librarySyncService.ts";
import type { Sql } from "../supabase/functions/_shared/sql.ts";
import { Clock, FakeAuth, call } from "./support/PremiumBackendHarness.ts";

/* Step 2: the account's library (metadata only) in sync between Android and the Lumeo Web, on a real
 * Postgres (PGlite) with the real migration. Nothing is applied to any real project. */
const MIGRATION = "supabase/migrations/202612010001_library_sync.sql";
let migrated: Promise<PGlite> | null = null;
const open: PGlite[] = [], perTest: PGlite[] = [];
after(async () => { for (const db of open.splice(0)) await db.close().catch(() => undefined); });
afterEach(async () => { for (const db of perTest.splice(0)) await db.close().catch(() => undefined); });

async function world() {
  migrated ??= PGlite.create().then(async db => { open.push(db); await db.exec(readFileSync(MIGRATION, "utf8")); return db; });
  const db = await (await migrated).clone(); perTest.push(db);
  const wrap = (runner: { query: PGlite["query"] }): Sql => ({
    query: async <T>(text: string, params: readonly unknown[] = []) => (await runner.query<T>(text, params as unknown[])).rows,
    transaction: work => db.transaction(tx => work(wrap(tx))),
  });
  const sql = wrap(db), clock = new Clock(Date.parse("2026-12-01T12:00:00Z")), auth = new FakeAuth(clock);
  const handler = libraryHandler({ sql, auth, now: clock.now, log: () => undefined });
  const api = (uid: string, path: string, body: unknown = {}) => call(handler, `/library${path}`, { uid, body });
  const ok = async (uid: string, path: string, body: unknown = {}) => { const result = await api(uid, path, body); assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body as Record<string, any>; };
  return { sql, db, clock, auth, api, ok };
}
const book = (id: string, title: string, updatedAt: number, deleted = false) => ({ kind: "book", id, payload: deleted ? null : { id, title }, updatedAt, deleted });

describe("Sincronização da biblioteca: servidor", () => {
  it("o que um aparelho envia o outro recebe, só o que mudou depois do cursor", async () => {
    const { ok } = await world();
    assert.deepEqual(await ok("ana", "/push", { items: [book("b1", "Dom Casmurro", 1000), { kind: "progress", id: "b1", payload: { percent: 42 }, updatedAt: 1000, deleted: false }] }), { accepted: 2, ignored: 0 });
    const first = await ok("ana", "/pull", { since: 0 });
    assert.deepEqual(first.items.map((item: { kind: string; id: string }) => `${item.kind}:${item.id}`), ["book:b1", "progress:b1"]);
    assert.equal((await ok("ana", "/pull", { since: first.cursor })).items.length, 0);
    await ok("ana", "/push", { items: [book("b1", "Dom Casmurro (ed. revista)", 2000)] });
    const next = await ok("ana", "/pull", { since: first.cursor });
    assert.deepEqual(next.items.map((item: { payload: { title: string } }) => item.payload.title), ["Dom Casmurro (ed. revista)"]);
    assert.equal((await ok("bia", "/pull", { since: 0 })).items.length, 0, "cada conta vê só a sua");
  });

  it("a última edição vence; exclusão vence empate; relógio adiantado não ganha para sempre", async () => {
    const { ok, clock } = await world();
    await ok("ana", "/push", { items: [book("b1", "novo", 2000)] });
    assert.deepEqual(await ok("ana", "/push", { items: [book("b1", "velho", 1000)] }), { accepted: 0, ignored: 1 });
    await ok("ana", "/push", { items: [book("b1", "", 2000, true)] });
    const [item] = (await ok("ana", "/pull", { since: 0 })).items;
    assert.equal(item.deleted, true);
    await ok("ana", "/push", { items: [book("b2", "futuro", clock.now() + 10 * 86_400_000)] });
    const future = (await ok("ana", "/pull", { since: 0 })).items.find((value: { id: string }) => value.id === "b2");
    assert.equal(future.updatedAt, clock.now() + 86_400_000, "no máximo 1 dia à frente");
  });

  it("recusa o que não é da biblioteca e conteúdo grande demais; limita requisições", async () => {
    const { api, ok } = await world();
    assert.equal((await api("ana", "/push", { items: [{ kind: "file", id: "x", payload: {}, updatedAt: 1, deleted: false }] })).status, 400);
    assert.equal((await api("ana", "/push", { items: [{ kind: "book", id: "x", payload: { cover: "x".repeat(40_000) }, updatedAt: 1, deleted: false }] })).body.error?.message, "PAYLOAD_TOO_LARGE");
    assert.equal((await api("ana", "/push", { items: Array.from({ length: 201 }, (_, i) => book(`b${i}`, "t", 1)) })).status, 400);
    for (let index = 0; index < REQUESTS_PER_MINUTE - 3; index++) await ok("ana", "/pull", { since: 0 });
    assert.equal((await api("ana", "/pull", { since: 0 })).status, 429);
  });

  it("páginas de no máximo PULL_LIMIT, em ordem, até o fim", async () => {
    const { ok } = await world();
    for (let start = 0; start < 600; start += 200) await ok("ana", "/push", { items: Array.from({ length: 200 }, (_, i) => book(`b${start + i}`, "t", 1000 + start + i)) });
    const first = await ok("ana", "/pull", { since: 0 });
    assert.equal(first.items.length, PULL_LIMIT); assert.equal(first.more, true);
    const second = await ok("ana", "/pull", { since: first.cursor });
    assert.equal(second.items.length, 100); assert.equal(second.more, false);
  });

  it("a biblioteca do site antigo é copiada uma vez, só para o mesmo e-mail verificado", async () => {
    const { sql, ok, auth } = await world();
    await sql.query("create schema auth");
    await sql.query("create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz)");
    await sql.query("create table public.user_library_books (user_id uuid, book_id text, metadata jsonb, added_at timestamptz default now(), updated_at timestamptz default now(), primary key (user_id, book_id))");
    await sql.query("create table public.user_preferences (user_id uuid primary key, theme text, updated_at timestamptz default now())");
    await sql.query("insert into auth.users values ('11111111-1111-4111-8111-111111111111', 'Ana@Example.com', now())");
    await sql.query(`insert into public.user_library_books (user_id, book_id, metadata) values ('11111111-1111-4111-8111-111111111111', 'old-1', '{"title":"Livro antigo"}')`);
    await sql.query("insert into public.user_preferences (user_id, theme) values ('11111111-1111-4111-8111-111111111111', 'dark')");
    auth.users.set("ana", { email: "ana@example.com", emailVerified: false });
    assert.equal((await ok("ana", "/claim-legacy")).reason, "EMAIL_NOT_VERIFIED");
    auth.users.set("ana", { email: "ana@example.com", emailVerified: true });
    assert.deepEqual(await ok("ana", "/claim-legacy"), { claimed: 2 });
    const items = (await ok("ana", "/pull", { since: 0 })).items;
    assert.deepEqual(items.map((item: { kind: string; id: string }) => `${item.kind}:${item.id}`).sort(), ["book:old-1", "preference:legacy-web"]);
    assert.equal(items.find((item: { kind: string }) => item.kind === "preference").payload.user_id, undefined, "o id do usuário antigo não vem junto");
    auth.users.set("outra", { email: "ana@example.com", emailVerified: true });
    assert.equal((await ok("outra", "/claim-legacy")).reason, "ALREADY_CLAIMED", "nunca duas vezes");
  });

  it("sem as tabelas do site antigo, nada acontece", async () => {
    const { ok, auth } = await world();
    auth.users.set("ana", { email: "ana@example.com", emailVerified: true });
    assert.deepEqual(await ok("ana", "/claim-legacy"), { claimed: 0, reason: "NO_LEGACY_LIBRARY" });
  });

  it("excluir a conta apaga tudo o que ela sincronizou (ligado à exclusão existente, só onde a migração existir)", async () => {
    const { ok, sql } = await world();
    await ok("ana", "/push", { items: [book("b1", "t", 1)] });
    await ok("bia", "/push", { items: [book("b1", "t", 1)] });
    await sql.transaction(tx => eraseLibrary(tx, "ana"));
    assert.equal((await sql.query("select 1 from library.items where uid = 'ana'")).length, 0);
    assert.equal((await sql.query("select 1 from library.items where uid = 'bia'")).length, 1);
    assert.deepEqual(ACCOUNT_DATA_ERASES.map(([table]) => table), ["library.items", "community.authors"]);
    const account = readFileSync("supabase/functions/_shared/accountService.ts", "utf8");
    assert.match(account, /for \(const \[table, erase\] of REWARD_ERASES\)/, "o laço existente continua igual");
    assert.match(account, /for \(const \[table, erase\] of ACCOUNT_DATA_ERASES\) \{\s*const \[present\] = await tx\.query<\{ found: string \| null \}>\("select to_regclass\(\$1\)::text as found", \[table\]\);\s*if \(present\?\.found\) await erase\(tx, uid\);/);
  });

  it("schema privado: RLS ligado e nenhuma política", async () => {
    const { sql } = await world();
    const tables = await sql.query<{ rowsecurity: boolean }>("select rowsecurity from pg_tables where schemaname = 'library'");
    assert.ok(tables.length === 3 && tables.every(table => table.rowsecurity));
    const code = readFileSync(MIGRATION, "utf8").split("\n").filter(line => !line.trim().startsWith("--")).join("\n");
    assert.doesNotMatch(code, /create policy|grant /i);
  });
});
