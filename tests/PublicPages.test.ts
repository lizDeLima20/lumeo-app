import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { communityHandler } from "../supabase/functions/_shared/communityService.ts";
import type { Sql } from "../supabase/functions/_shared/sql.ts";
import { escapeHtml, publicPageResponse, renderAuthorPage, renderWorkPage, type PublicWork } from "../server/src/publicPages/PublicPageRenderer";
import { LumeoCommunity } from "../src/community/LumeoCommunity";
import { Clock, FakeAuth, call } from "./support/PremiumBackendHarness.ts";

/* Step 5: public pages of approved works and authors, shareable by link, with the way to install
 * Lumeo for Android. Server routes on a real Postgres (PGlite); the HTML and the Vercel function. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const MIGRATION = "supabase/migrations/202611290001_community.sql";
let migrated: Promise<PGlite> | null = null;
const open: PGlite[] = [], perTest: PGlite[] = [];
after(async () => { for (const db of open.splice(0)) await db.close().catch(() => undefined); });
afterEach(async () => { for (const db of perTest.splice(0)) await db.close().catch(() => undefined); });

async function world() {
  migrated ??= PGlite.create().then(async db => { open.push(db); await db.exec(readFileSync(MIGRATION, "utf8")); return db; });
  const db = await (await migrated).clone(); perTest.push(db);
  const wrap = (runner: { query: PGlite["query"] }): Sql => ({ query: async <T>(text: string, params: readonly unknown[] = []) => (await runner.query<T>(text, params as unknown[])).rows, transaction: work => db.transaction(tx => work(wrap(tx))) });
  const sql = wrap(db), handler = communityHandler({ sql, auth: new FakeAuth(new Clock()), log: () => undefined });
  await sql.query("insert into community.authors (uid, pen_name, bio) values ('ana', 'Ana Lume', 'Escrevo HQs.'), ('zeca', 'Zeca', '')");
  const work = async (status: string, author = "ana") => (await sql.query<{ id: string }>(`insert into community.works (author_uid, kind, title, synopsis, genre, status, review_note, published_at)
    values ($1, 'comic', 'A Torre', 'Uma jovem sobe a torre.', 'fantasy', $2, 'nota interna da moderação', now()) returning id`, [author, status]))[0]!.id;
  const get = (path: string) => handler(new Request(`https://x.supabase.co/functions/v1/community${path}`, { method: "GET" }));
  return { sql, work, get, handler };
}

describe("Rotas públicas da Comunidade (sem login)", () => {
  it("obra publicada aparece; rascunho, revisão, rejeitada ou de autor suspenso não", async () => {
    const { sql, work, get } = await world();
    const published = await work("published");
    const response = await get(`/public/work/${published}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /s-maxage=300/);
    const body = await response.json() as { work: Record<string, unknown> };
    assert.equal(body.work.title, "A Torre");
    assert.equal(JSON.stringify(body).includes("nota interna"), false, "nota da moderação nunca é pública");
    for (const status of ["draft", "pending", "rejected", "removed"]) assert.equal((await get(`/public/work/${await work(status)}`)).status, 404, status);
    await sql.query("update community.authors set status = 'suspended' where uid = 'ana'");
    assert.equal((await get(`/public/work/${published}`)).status, 404);
  });

  it("página do autor: perfil e só as obras publicadas; ids estranhos são recusados", async () => {
    const { work, get } = await world();
    await work("published"); await work("pending");
    const body = await (await get("/public/author/ana")).json() as { author: { penName: string }; works: unknown[] };
    assert.equal(body.author.penName, "Ana Lume"); assert.equal(body.works.length, 1);
    assert.equal((await get("/public/author/ninguem")).status, 404);
    assert.equal((await get("/public/work/nao-e-uuid")).status, 404);
    assert.equal((await get("/public/../mod/queue")).status, 405, "fora do padrão: cai no caminho que exige POST e login");
  });

  it("o resto da Comunidade continua exigindo login", async () => {
    const { handler } = await world();
    assert.equal((await call(handler, "/community/feed", {})).status, 401);
  });
});

describe("Página HTML pública", () => {
  const work: PublicWork = { id: "11111111-1111-4111-8111-111111111111", kind: "comic", title: "<script>alert(1)</script> A Torre", synopsis: "Uma jovem \"sobe\" a torre & desce.",
    genre: "fantasy", language: "pt-BR", coverUrl: "https://drive.google.com/thumbnail?id=abc&sz=w800", authorUid: "ana", authorName: "Ana <b>Lume</b>", aiUsage: "assisted", likes: 3, publishedAt: null };

  it("escapa tudo o que vem do autor; metadados de compartilhamento e de livro; instalar o Android", () => {
    const html = renderWorkPage(work, "https://lumeo.example");
    assert.doesNotMatch(html, /<script>alert/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; A Torre/);
    assert.match(html, /<meta property="og:title" content="&lt;script&gt;alert\(1\)&lt;\/script&gt; A Torre — Ana &lt;b&gt;Lume&lt;\/b&gt;">/);
    assert.match(html, /<meta property="og:image" content="https:\/\/drive\.google\.com\/thumbnail\?id=abc&amp;sz=w800">/);
    assert.match(html, /<link rel="canonical" href="https:\/\/lumeo\.example\/obra\/11111111-1111-4111-8111-111111111111">/);
    assert.match(html, /"@type":"ComicStory"/);
    assert.doesNotMatch(html.split('application/ld+json">')[1]!.split("</script>")[0]!, /</, "o JSON-LD não pode fechar a tag");
    assert.match(html, /href="https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.lumeo\.reader"/);
    assert.match(html, /com ajuda de IA/);
    assert.match(html, /<html lang="pt-BR">/);
  });

  it("capa de endereço não permitido não aparece; página do autor; idiomas", () => {
    const html = renderWorkPage({ ...work, coverUrl: "https://evil.example/x.jpg", language: "es" }, "https://lumeo.example");
    assert.doesNotMatch(html, /evil\.example/);
    assert.match(html, /Descargar Lumeo para Android/);
    const author = renderAuthorPage({ uid: "ana", penName: "Ana", bio: "Bio", photoUrl: "javascript:alert(1)" }, [work], "https://lumeo.example", "en-US");
    assert.doesNotMatch(author, /javascript:/);
    assert.match(author, /href="\/obra\/11111111-1111-4111-8111-111111111111"/);
    assert.equal(escapeHtml(`<'">&`), "&lt;&#39;&quot;&gt;&amp;");
  });

  it("função da Vercel: id inválido, não encontrada, servidor fora do ar e sucesso com cache", async () => {
    const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const base = { origin: "https://lumeo.example", acceptLanguage: "es-ES,es;q=0.9", server: "https://x/functions/v1" };
    assert.equal((await publicPageResponse({ ...base, type: "work", id: "../../etc" }, reply(200, {}))).status, 404);
    const missing = await publicPageResponse({ ...base, type: "work", id: work.id }, reply(404, {}));
    assert.equal(missing.status, 404); assert.match(missing.body, /Esta página no está disponible/);
    const down = await publicPageResponse({ ...base, type: "work", id: work.id }, (async () => { throw new Error("offline"); }) as unknown as typeof fetch);
    assert.equal(down.status, 503); assert.equal(down.headers["cache-control"], "no-store");
    const ok = await publicPageResponse({ ...base, type: "work", id: work.id }, reply(200, { work }));
    assert.equal(ok.status, 200); assert.match(ok.headers["cache-control"]!, /s-maxage=600/);
    assert.match(ok.headers["content-type"]!, /text\/html/);
  });

  it("links /obra e /autor apontam para a função; o BFF e o app continuam com as mesmas regras", () => {
    const config = JSON.parse(read("vercel.json")) as { rewrites: { source: string; destination: string }[] };
    assert.deepEqual(config.rewrites.slice(0, 2).map(rule => [rule.source, rule.destination]), [["/obra/:id", "/api/share?type=work&id=:id"], ["/autor/:id", "/api/share?type=author&id=:id"]]);
    assert.ok(config.rewrites.some(rule => rule.source === "/api/:path*" && rule.destination === "/api/index?__lumeo_route=:path*"));
  });
});

describe("Compartilhar: link da obra no site, link da Play no Android", () => {
  it("site com domínio público: link da obra; sem domínio: link oficial da Play", () => {
    const community = new LumeoCommunity({} as never, { displayName: null, photoUrl: null }, { load: async () => null, save: async () => undefined, remove: async () => undefined });
    const work = { id: "11111111-1111-4111-8111-111111111111", title: "A Torre", authorName: "Ana" };
    assert.match(community.shareMessage(work, "https://lumeo.example"), /https:\/\/lumeo\.example\/obra\/11111111-1111-4111-8111-111111111111$/);
    assert.match(community.shareMessage(work, null), /play\.google\.com\/store\/apps\/details\?id=com\.lumeo\.reader$/);
    assert.equal(LumeoCommunity.publicBase("http://inseguro.example"), null);
    assert.equal(LumeoCommunity.publicBase("https://lumeo.example/qualquer"), "https://lumeo.example");
  });
});
