import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const css = () => readFileSync("src/styles/catalog.css", "utf8");
const view = () => readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
const icon = () => readFileSync("src/views/DownloadProgressIcon.ts", "utf8");

describe("vitrine Explorar: três capas por linha", () => {
  it("usa três colunas proporcionais com espaçamento mínimo e sem cartões", () => {
    const rules = css();
    // Three proportional columns on a phone with only a few pixels between covers (4, 5 or 7 on larger screens).
    const grid = /\.catalog\.personal-drive-library \.catalog__grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);column-gap:(\d+)px;row-gap:\d+px;margin:0;padding:0 \d+px\}/.exec(rules);
    assert.ok(grid, "three proportional columns"); assert.ok(Number(grid![1]) <= 6, "minimal spacing between covers");
    assert.match(rules, /\.catalog\.personal-drive-library \.catalog-card\{[^}]*margin:0;padding:0;border:0;[^}]*background:transparent;box-shadow:none\}/);
    assert.match(rules, /\.catalog\.personal-drive-library \.catalog-card__cover img\{[^}]*object-fit:contain/, "a capa nunca é cortada nem deformada");
    assert.match(rules, /-webkit-line-clamp:2;[^}]*font-size:\.68rem/, "título pequeno com no máximo duas linhas");
  });
  it("aproxima a grade das bordas no celular sem criar rolagem horizontal", () => {
    const rules = css();
    // Close to the edges without ever going past the page: no negative side margin (scripts/check-responsive.mjs
    // also renders Explorar on 11 screens and fails on any sideways scroll).
    assert.equal(/personal-drive-library[^{}]*\.catalog__grid\{[^}]*margin-inline:calc\(-/.test(rules), false, "nunca passa da margem do page-shell");
    assert.match(readFileSync("scripts/check-responsive.mjs", "utf8"), /\["explorar", `explore\.html/);
    // Full-bleed sections (the search row, the welcome art) may span the screen only when centred on it.
    const wide = [...rules.matchAll(/personal-drive-library[^{}]*\{([^}]*100vw[^}]*)\}/g)].map(match => match[1]!);
    assert.ok(wide.every(rule => rule.includes("margin-inline:calc(50% - 50vw)")), "100vw only as a centred full-bleed band");
  });
  it("mostra só o título na grade, sem ano nem sinopse", () => {
    const source = view();
    assert.equal(source.includes("catalog-card__year"), false);
    assert.match(source, /catalog-card__title/);
  });
});

describe("ícone de download com progresso real", () => {
  it("troca o botão roxo preenchido por um ícone contornado cuja área de toque é o próprio ícone", () => {
    const rules = css();
    // Was 44px. With covers ~90px wide, 44px took half of the cover and a touch meant for the
    // synopsis downloaded the book; only the icon (34px) may download.
    assert.match(rules, /\.catalog\.personal-drive-library \.catalog-card__quick-action\{[^}]*width:2\.3rem;height:2\.3rem;[^}]*background:transparent/);
    assert.equal(view().includes("button--primary catalog-card__quick-action"), false);
  });
  it("o anel e a seta seguem só a fração de bytes recebida; sem tamanho, só um indicador de atividade", () => {
    const source = icon();
    assert.match(source, /strokeDashoffset = String\(100 - value\)/);
    assert.match(source, /setAttribute\("height", String\(32 \* value \/ 100\)\)/);
    assert.match(source, /if \(percent == null\) \{ this\.set\("indeterminate"\); return; \}/);
    assert.equal(/setInterval|requestAnimationFrame/.test(source), false, "nenhum progresso simulado");
  });
  it("o toque no ícone não abre os detalhes, a conclusão vem depois de salvar e o livro abre sozinho", () => {
    const source = view();
    assert.match(source, /action\.addEventListener\("click", event => \{ event\.stopPropagation\(\);/);
    assert.match(source, /icon\.set\("done", 100\);[^\n]*await this\.refreshGenres\(\); this\.saved\(book\);[^\n]*\n(?:[^\n]*\n){0,2}[^\n]*this\.open\(book\.id\);/);
    assert.match(source, /catch \(error\) \{ button\.disabled = false;[^}]*icon\.set\("error", 0\)/, "falha interrompe a animação e permite tentar de novo");
    assert.equal(/%`/.test(source), false, "nenhuma porcentagem numérica no botão");
  });
});
