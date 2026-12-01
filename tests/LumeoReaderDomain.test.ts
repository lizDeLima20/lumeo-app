import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import middleware, { config as middlewareConfig, rootTarget } from "../middleware";
import { DEFAULT_WEB_ORIGINS, webOrigins, withCors } from "../supabase/functions/_shared/cors";

/* lumeoreader.com: the public home page, CORS for the Lumeo Web, Firebase's sign-in on the own domain,
 * App Links - while lumeo-livros.vercel.app and everything the Android app uses stay as they were. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const vercel = JSON.parse(read("vercel.json")) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
  rewrites: { source: string; destination: string; has?: unknown[] }[];
  redirects?: { source: string; destination: string; has?: { type: string; value: string }[]; permanent?: boolean }[];
};
const echo = async (request: Request) => new Response(JSON.stringify({ method: request.method }), { status: 200, headers: { "content-type": "application/json" } });

describe("lumeoreader.com: CORS das funções para o Lumeo Web", () => {
  const handler = withCors(echo, webOrigins(undefined));

  it("o Android (sem Origin) passa exatamente como antes, sem cabeçalho nenhum a mais", async () => {
    const response = await handler(new Request("https://x/functions/v1/premium/entitlement", { method: "POST" }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal(response.headers.get("vary"), null);
  });

  it("os sites do Lumeo (novo e antigo) recebem CORS; o pré-voo responde 204", async () => {
    for (const origin of ["https://lumeoreader.com", "https://www.lumeoreader.com", "https://lumeo-livros.vercel.app"]) {
      const preflight = await handler(new Request("https://x/community/feed", { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } }));
      assert.equal(preflight.status, 204, origin);
      assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
      assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /authorization/);
      const answer = await handler(new Request("https://x/community/feed", { method: "POST", headers: { origin } }));
      assert.equal(answer.headers.get("access-control-allow-origin"), origin);
      assert.match(answer.headers.get("vary") ?? "", /Origin/);
    }
  });

  it("qualquer outro site é recusado (nada de '*')", async () => {
    const preflight = await handler(new Request("https://x/community/feed", { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
    const answer = await handler(new Request("https://x/community/feed", { method: "POST", headers: { origin: "https://evil.example" } }));
    assert.equal(answer.headers.get("access-control-allow-origin"), null);
  });

  it("LUMEO_WEB_ORIGINS troca a lista, só com endereços válidos", () => {
    assert.deepEqual(webOrigins("https://lumeoreader.com, http://localhost:5173"), ["https://lumeoreader.com", "http://localhost:5173"]);
    assert.deepEqual(webOrigins("*, http://evil.example, https://x.com/path"), DEFAULT_WEB_ORIGINS);
    assert.deepEqual(webOrigins(""), DEFAULT_WEB_ORIGINS);
  });

  it("aplicado às funções que o site chama (community, library, premium), não às do Android só", () => {
    for (const name of ["community", "library", "premium"]) assert.match(read(`supabase/functions/${name}/index.ts`), /withCors\(.*webOrigins\(env\("LUMEO_WEB_ORIGINS"\)\)\)\);/s, name);
    for (const name of ["account", "rewards", "account-admin"]) assert.doesNotMatch(read(`supabase/functions/${name}/index.ts`), /withCors/, name);
  });
});

describe("lumeoreader.com: página inicial pública", () => {
  it("a raiz de lumeoreader.com mostra a página inicial; o domínio antigo continua com o app", () => {
    assert.equal(middlewareConfig.matcher, "/");
    const home = middleware(new Request("https://lumeoreader.com/"));
    assert.equal(home.headers.get("x-middleware-rewrite"), "https://lumeoreader.com/home.html");
    assert.equal(middleware(new Request("https://www.lumeoreader.com/")).headers.get("x-middleware-rewrite"), "https://www.lumeoreader.com/home.html");
    for (const other of ["https://lumeo-livros.vercel.app/", "https://lumeo-livros-git-x.vercel.app/", "https://evil-lumeoreader.com/"]) {
      const response = middleware(new Request(other));
      assert.equal(response.headers.get("x-middleware-rewrite"), null, other);
      assert.equal(response.headers.get("x-middleware-next"), "1", other);
    }
    assert.ok(vercel.rewrites.some(rule => rule.source === "/sobre" && rule.destination === "/home.html"));
  });

  it("descreve o app, as funcionalidades, a privacidade e o suporte, nos 4 idiomas", () => {
    const html = read("public/home.html");
    const blocks = html.split(/<div class="t t-/).slice(1);
    assert.equal(blocks.length, 4);
    for (const [index, locale] of ["pt-BR", "pt-PT", "en", "es"].entries()) {
      const block = blocks[index]!;
      assert.ok(block.startsWith(`${locale}" lang="${locale}">`), locale);
      assert.match(block, /Google Play/, locale);
      assert.equal((block.match(/<article class="card">/g) ?? []).length, 6, `${locale}: 6 funcionalidades`);
    }
    for (const required of ['href="/privacy"', 'href="/privacy#en"', 'href="/privacy#es"', 'href="/privacy#pt-PT"', "/excluir-conta", "mailto:", "https://play.google.com/store/apps/details?id=com.lumeo.reader", '<link rel="canonical" href="https://lumeoreader.com/">'])
      assert.ok(html.includes(required), required);
    assert.ok(html.includes("nunca cria, altera, move ou exclui"), "a mesma promessa da Política de Privacidade (só leitura)");
  });

  it("compatível com a CSP do site: nenhum script embutido nem de fora; o JS só escolhe o idioma", () => {
    const html = read("public/home.html");
    assert.deepEqual([...html.matchAll(/<script\b[^>]*>/g)].map(match => match[0]), ['<script src="/home.js" defer>']);
    assert.doesNotMatch(html, /<script>|\son[a-z]+=/);
    assert.doesNotMatch(html, /https?:\/\/(?!play\.google\.com|lumeoreader\.com)[^"'\s]+\.(js|css)/);
    const js = read("public/home.js");
    assert.doesNotMatch(js, /fetch|XMLHttpRequest|localStorage|cookie/);
  });
});

describe("lumeoreader.com: Firebase, App Links e o domínio antigo preservado", () => {
  it("www vai para o domínio principal; o domínio antigo nunca é redirecionado", () => {
    assert.deepEqual(vercel.redirects, [{ source: "/:path*", has: [{ type: "host", value: "www.lumeoreader.com" }], destination: "https://lumeoreader.com/:path*", permanent: true }]);
    assert.doesNotMatch(JSON.stringify(vercel.redirects), /lumeo-livros/);
  });

  it("o login do Firebase pode usar o próprio domínio (/__/auth): só o próprio site pode pôr o Lumeo num quadro", () => {
    assert.ok(vercel.rewrites.some(rule => rule.source === "/__/auth/:path*" && rule.destination === "https://lumeo-leitor.firebaseapp.com/__/auth/:path*"));
    assert.equal(vercel.headers[0]!.source, "/(.*)");
    const csp = vercel.headers[0]!.headers.find(item => item.key === "Content-Security-Policy")!.value;
    assert.match(csp, /frame-ancestors 'self'(;|$)/, "outros sites continuam sem poder emoldurar o Lumeo");
    assert.match(csp, /frame-src https:\/\/\*\.firebaseapp\.com 'self'/);
  });

  it("o que o Android em produção usa continua igual: /api, app-ads.txt, privacidade e exclusão de conta", () => {
    assert.ok(vercel.rewrites.some(rule => rule.source === "/api/:path*" && rule.destination === "/api/index?__lumeo_route=:path*"));
    const last = vercel.rewrites.at(-1)!;
    assert.equal(last.destination, "/index.html");
    for (const path of ["/privacy", "/excluir-conta", "/delete-account"]) assert.ok(vercel.rewrites.some(rule => rule.source === path));
    for (const rule of [...vercel.rewrites, ...(vercel.redirects ?? [])]) assert.notEqual(rule.source, "/app-ads.txt");
    assert.match(read("public/app-ads.txt"), /^google\.com, pub-\d{16}, DIRECT, f08c47fec0942fa0/);
  });

  it("App Links: o pacote e a chave de assinatura do app; páginas públicas com endereço canônico fixo", () => {
    const links = JSON.parse(read("public/.well-known/assetlinks.json")) as { target: { package_name: string; sha256_cert_fingerprints: string[] } }[];
    assert.equal(links[0]!.target.package_name, "com.lumeo.reader");
    // Play App Signing (Google's key: what installs from the Play Store carry, Android ≤16 and the 17+ rotation)
    // and the Lumeo release key (the APK sold through Hotmart), read from the signed packages on 2026-11-30.
    assert.deepEqual(links[0]!.target.sha256_cert_fingerprints, [
      "04:FF:33:46:38:34:B9:C1:21:0A:C0:69:2E:17:D0:D9:20:A4:9A:5B:43:9B:88:0F:AD:14:39:94:71:CF:40:41",
      "8B:F5:EE:26:1B:E0:85:F9:9C:78:56:6F:32:4B:DC:86:55:62:E6:25:45:AE:02:00:8B:C9:CF:E7:C6:CA:5C:01",
      "C3:CA:94:DF:8A:18:01:BC:19:80:AB:84:D3:86:22:E8:25:B0:F6:A1:B9:8D:21:B9:8C:73:8B:20:D5:D3:4E:63"]);
    assert.ok(read("docs/GOOGLE_PLAY.md").includes("04:FF:33:46"), "a chave da Play documentada");
    const share = read("api/share.ts");
    assert.match(share, /"https:\/\/lumeoreader\.com"/);
    assert.doesNotMatch(share, /headers\.host|x-forwarded-host/, "o Host da requisição nunca vira o endereço canônico");
    assert.match(read("public/robots.txt"), /Disallow: \/api\//);
  });
});

describe("lumeoreader.com como o próprio Lumeo Web (transição preparada, não ativada)", () => {
  it("hoje a raiz continua sendo a página inicial da verificação OAuth; LUMEO_ROOT=app vira o app, sem código novo", () => {
    assert.equal(rootTarget("lumeoreader.com", {}), "home", "sem a variável: a página cadastrada no OAuth continua na raiz");
    assert.equal(rootTarget("www.lumeoreader.com", {}), "home");
    assert.equal(rootTarget("lumeoreader.com", { LUMEO_ROOT: "app" }), "app");
    assert.equal(rootTarget("LumeoReader.com", { LUMEO_ROOT: " APP " }), "app");
    assert.equal(rootTarget("lumeoreader.com", { LUMEO_ROOT: "qualquer" }), "home", "só o valor exato muda");
    for (const host of ["lumeo-livros.vercel.app", "localhost", "lumeo-livros-git-x-delima-dev.vercel.app"]) {
      assert.equal(rootTarget(host, {}), "app", host); assert.equal(rootTarget(host, { LUMEO_ROOT: "app" }), "app", host);
    }
    const previous = process.env.LUMEO_ROOT;
    try {
      process.env.LUMEO_ROOT = "app";
      assert.equal(middleware(new Request("https://lumeoreader.com/")).headers.get("x-middleware-next"), "1");
      delete process.env.LUMEO_ROOT;
      assert.equal(middleware(new Request("https://lumeoreader.com/")).headers.get("x-middleware-rewrite"), "https://lumeoreader.com/home.html");
    } finally { if (previous === undefined) delete process.env.LUMEO_ROOT; else process.env.LUMEO_ROOT = previous; }
  });

  it("a página institucional fica em /sobre em qualquer domínio e o app instalado ainda consegue abri-la", () => {
    const vercel = JSON.parse(read("vercel.json")) as { rewrites: { source: string; destination: string }[] };
    for (const source of ["/sobre", "/sobre/"]) assert.ok(vercel.rewrites.some(rule => rule.source === source && rule.destination === "/home.html"), source);
    assert.match(read("public/home.js"), /window\.location\.pathname === "\/" && window\.matchMedia/, "só a raiz manda o app instalado para a biblioteca");
    const docs = read("docs/DOMINIO_LUMEOREADER.md");
    assert.match(docs, /## Transição/); assert.match(docs, /LUMEO_ROOT=app/);
  });
});
