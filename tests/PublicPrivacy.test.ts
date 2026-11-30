import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PUBLIC_ANDROID_PRIVACY } from "../scripts/public-privacy-content";
import { renderPublicPrivacy } from "../scripts/public-privacy";

describe("política Android na URL pública existente", () => {
  const policy = PUBLIC_ANDROID_PRIVACY;
  const html = renderPublicPrivacy(policy);

  it("inclui o conteúdo Android no HTML sem depender do login ou de JavaScript", () => {
    assert.match(html, /<html lang="pt-BR">/);
    assert.match(html, /https:\/\/lumeo-livros\.vercel\.app\/privacy/);
    // The services the app really uses: Firebase Authentication for sign-in; Lumeo's server (purchases,
    // rewarded videos) is on Supabase - the Firebase Cloud Functions/Firestore backend was never used.
    for (const required of ["Firebase Authentication", "Supabase", "Google Drive", "drive.readonly", "MP3", "Google Play", "Hotmart", "AdMob", "Limited Use"]) assert.ok(html.includes(required), required);
    assert.equal((html.match(/<section>/g) ?? []).length, policy.sections.length);
    assert.doesNotMatch(html, /Cloud Functions|Cloud Firestore|setembro de 2026|<script|<form|<iframe/);
    assert.match(html, /href="\/login"/);
  });

  it("sinaliza pendências sem anunciar exclusão, UID ou migração não aprovados", () => {
    assert.match(html, /prazos específicos de retenção/);
    assert.match(html, /não estabelece prazo genérico nem promete eliminação automática/);
    assert.match(html, /não equivale a excluir a conta no Firebase/);
    assert.match(html, /identificação jurídica do responsável.*ainda precisa ser confirmada/);
    assert.match(html, /não cancela automaticamente uma assinatura nem gera reembolso/);
    assert.doesNotMatch(html, /delete-account|Configurações → Excluir conta e dados|protocolo|migração|separação por UID/);
    assert.doesNotMatch(html, /é feita a pedido, pelo canal de contato abaixo/);
  });

  it("identifica o serviço e o contato oficial com link de e-mail", () => {
    assert.match(html, /Nome público do serviço: Lumeo Android/);
    assert.match(html, /E-mail oficial de contato, suporte e privacidade: delima20k@gmail\.com/);
    assert.match(html, /href="mailto:delima20k@gmail.com"/);
  });

  it("prepara pacote isolado só da política sem código do aplicativo ou Firebase", () => {
    const folder = "artifacts/privacy-only-publication/";
    const manifest = JSON.parse(readFileSync(folder + "manifest.json", "utf8"));
    assert.equal(manifest.scope, "public-privacy-only");
    assert.equal(manifest.readyForProduction, false);
    assert.equal(manifest.deploymentPerformed, false);
    assert.equal(readFileSync(folder + "privacy.html", "utf8"), html);
    const changes = JSON.parse(readFileSync(folder + "route-changes.json", "utf8"));
    assert.deepEqual(changes.prependRewrites, [{ source: "/privacy", destination: "/privacy.html" }, { source: "/privacy/", destination: "/privacy.html" }]);
    assert.equal(manifest.deletionPage, undefined);
  });

  it("escapa conteúdo para impedir que texto da política injete HTML executável", () => {
    const unsafe = renderPublicPrivacy({ title: '<img src=x onerror="alert(1)">', updated: "Data & revisão", intro: "<script>test()</script>", sections: [{ heading: "A < B", paragraphs: ["<iframe src='x'>"] }] });
    assert.doesNotMatch(unsafe, /<script|<iframe|<img/);
    assert.match(unsafe, /&lt;script&gt;/);
    assert.match(unsafe, /Data &amp; revisão/);
  });

  it("usa a mesma fonte para o artefato público e preserva as rotas gerais do site", () => {
    assert.equal(readFileSync("public/privacy.html", "utf8"), html);
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    assert.deepEqual(config.rewrites.filter((route: { source: string }) => route.source === "/privacy" || route.source === "/privacy/"), [
      { source: "/privacy", destination: "/privacy.html" },
      { source: "/privacy/", destination: "/privacy.html" },
    ]);
    const fallback = config.rewrites.at(-1);
    assert.equal(fallback.destination, "/index.html");
    assert.ok(new RegExp(`^${fallback.source}$`).test("/login"));
    assert.ok(new RegExp(`^${fallback.source}$`).test("/library"));
    assert.ok(config.rewrites.some((route: { source: string; destination: string }) => route.source === "/api/:path*" && route.destination === "/api/index?__lumeo_route=:path*"));
  });
});
