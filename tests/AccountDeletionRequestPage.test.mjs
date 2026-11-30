import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { it } from "node:test";
import { createServer } from "node:http";

const html = readFileSync("public/excluir-conta.html", "utf8"), js = readFileSync("public/excluir-conta.js", "utf8");
function setup({ valid = true, value = "reader+livros@example.test", fail = false } = {}) {
  let submit, prevented = false;
  const destinations = [], elements = {
    "exclusion-request": { addEventListener(name, listener) { assert.equal(name, "submit"); submit = listener; }, reportValidity: () => valid },
    "account-email": { value }, "request-fields": { disabled: true }, "request-status": { textContent: "" }, "email-fallback": { href: "mailto:delima20k@gmail.com" },
  };
  runInNewContext(js, { document: { getElementById: id => elements[id] }, window: { location: { assign(href) { if (fail) throw new Error("no mail client"); destinations.push(href); } } } });
  return { elements, destinations, submit: () => { submit({ preventDefault() { prevented = true; } }); assert.equal(prevented, true); } };
}
it("página pública tem só um campo de e-mail, aviso de titularidade e nenhuma autenticação", () => {
  assert.match(html, /<html lang="pt-BR">/); assert.match(html, /Solicitação de Exclusão de Conta/); assert.match(html, /Lumeo Android/);
  assert.match(html, /https:\/\/lumeo-livros.vercel.app\/excluir-conta/);
  assert.equal((html.match(/<input\b/g) ?? []).length, 1); assert.match(html, /type="email"[^>]+required/);
  assert.match(html, /Solicitar exclusão de conta/); assert.match(html, /titularidade da conta será verificada/);
  assert.doesNotMatch(html, /type="password"|<iframe|firebase.*\.js|<script[^>]+https:/i);
  assert.match(html, /solicitar por e-mail a exclusão/);
  assert.match(html, /dados associados à conta serão tratados conforme as obrigações legais aplicáveis/);
  assert.doesNotMatch(html, /ainda precisam|antes da publicação|não estabelece prazos|hotmart|dias úteis|dias corridos/i, "nada interno, sem Hotmart, sem prazos ainda não aprovados");
  assert.match(html, /não cancela automaticamente assinaturas Google Play nem gera reembolso/);
  for (const language of ["pt-BR", "pt-PT", "en", "es"]) { assert.match(html, new RegExp(`<i id="${language}"></i>`)); assert.match(html, new RegExp(`href="#${language}"`)); assert.match(html, new RegExp(`<div class="t t-${language}" lang="${language}">`)); }
  assert.doesNotMatch(html, /Google Drive[^.]*(será|serão) apagad/);
  assert.match(html, /<noscript>/); assert.match(html, /action="mailto:delima20k@gmail.com"/);
});
it("botão abre mensagem codificada para suporte sem confirmar envio", () => {
  const page = setup(); assert.equal(page.elements["request-fields"].disabled, false); page.submit();
  assert.equal(page.destinations.length, 1); const href = new URL(page.destinations[0]);
  assert.equal(href.protocol, "mailto:"); assert.equal(href.pathname, "delima20k@gmail.com");
  assert.equal(href.searchParams.get("subject"), "Lumeo Android — Solicitação de exclusão de conta");
  assert.ok(href.searchParams.get("body").includes("reader+livros@example.test")); assert.ok(href.searchParams.get("body").includes("Solicito a exclusão"));
  assert.equal(page.elements["email-fallback"].href, page.destinations[0]); assert.match(page.elements["request-status"].textContent, /Nada foi enviado pelo site/);
});
it("e-mail inválido ou quebra de linha não abre mensagem e não há persistência ou rede", () => {
  for (const options of [{ valid: false }, { value: "user@example.test\r\nBcc:other@example.test" }]) {
    const page = setup(options); page.submit(); assert.equal(page.destinations.length, 0);
  }
  assert.doesNotMatch(js, /fetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|indexedDB|firebase|innerHTML/);
});
it("sem cliente de e-mail, mantém alternativa e não simula sucesso", () => {
  const page = setup({ fail: true }); page.submit();
  assert.match(page.elements["request-status"].textContent, /Nada foi enviado/); assert.match(page.elements["email-fallback"].href, /^mailto:/);
});
it("rota exata serve o HTML sem capturar login, biblioteca, privacidade ou API", async () => {
  const config = JSON.parse(readFileSync("vercel.json", "utf8"));
  const routes = config.rewrites.filter(route => route.destination === "/excluir-conta.html");
  assert.deepEqual(routes, [{ source: "/excluir-conta", destination: "/excluir-conta.html" }, { source: "/excluir-conta/", destination: "/excluir-conta.html" }]);
  for (const route of routes) for (const path of ["/login", "/library", "/privacy", "/api/me"]) assert.notEqual(route.source, path);
  const csp = config.headers.find(item => item.source === "/(.*)").headers.find(item => item.key === "Content-Security-Policy").value;
  assert.match(csp, /script-src 'self'/); assert.match(html, /<script src="\/excluir-conta.js" defer>/);
  const server = createServer((request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (routes.some(route => route.source === path)) { response.writeHead(200, { "content-type": "text/html; charset=utf-8" }); response.end(html); }
    else if (path === "/excluir-conta.js") { response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }); response.end(js); }
    else { response.writeHead(404); response.end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    for (const path of ["/excluir-conta", "/excluir-conta/", "/excluir-conta.js"]) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`); assert.equal(response.status, 200); assert.ok((await response.text()).length > 0);
    }
  } finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
