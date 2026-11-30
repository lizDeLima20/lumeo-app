import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { BookDownloadError } from "../src/diagnostics/StartTelemetry";
import { GoogleDriveLibraryService, type GoogleLibraryFile } from "../src/external/GoogleDriveLibraryService";
import { looksLikeIdentifier, TitleDetector } from "../src/metadata/TitleDetector";

/* Three fixes from the Phoenix test of 2026-11-24, light and targeted (no database, no browser):
 *  1. an EPUB imported from the phone took a hash for its title;
 *  2. that hash ran past the screen on the details page;
 *  3. a Drive download with no answer from the network was retried 4 times and worked only on the last. */

const MD5 = "9e107d9d372bb6826bd81d3542a419d6", SHA1 = "2fd4e1c67a2d28fced849ee1bb76e7391b93eb12";
const SHA256 = "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592", UUID = "123e4567-e89b-12d3-a456-426614174000";

describe("títulos de EPUB: identificadores nunca viram título", () => {
  it("reconhece hashes, UUIDs, IDs longos e números longos, com ou sem extensão e sufixo de cópia", () => {
    for (const value of [MD5, SHA1, SHA256, MD5.toUpperCase(), `${MD5}.epub`, `${MD5} (1).epub`, `${MD5}-2`, `${MD5}_3.pdf`, UUID, `urn:uuid:${UUID}`,
      `uuid:${UUID}`, UUID.replace(/-/g, ""), "1A2bC3dE4fG5hI6jK7lM8nO9pQ", "9788535914849", "1732457123456"]) {
      assert.equal(looksLikeIdentifier(value), true, value);
    }
  });
  it("títulos e nomes legítimos continuam sendo títulos", () => {
    for (const value of ["Dom Casmurro", "1984", "O Cortiço", "Harry Potter e a Pedra Filosofal", "pg2701-images-3", "Naruto_Vol_01_Cap_001",
      "Livro_Volume_2020_Edicao_Especial", "quem_pensa-enriquece", "CAFEBABEDEADBEEF", "deadbeef", "Batman The Man Who Laughs", "Capítulo 12", "A-Z", ""]) {
      assert.equal(looksLikeIdentifier(value), false, value);
    }
  });
  it("título legítimo nos metadados: mantido exatamente como antes", () => {
    const detector = new TitleDetector();
    assert.deepEqual(detector.detect({ title: "Quem Pensa Enriquece" }, `${MD5}.epub`), { value: "Quem Pensa Enriquece", confidence: "high" });
    assert.deepEqual(detector.detect({}, "quem_pensa-enriquece.pdf"), { value: "quem pensa enriquece", confidence: "low" });
  });
  it("hash nos metadados e nome do arquivo legível: usa o nome do arquivo", () => {
    assert.deepEqual(new TitleDetector().detect({ title: MD5 }, "Memórias Póstumas.epub"), { value: "Memórias Póstumas", confidence: "low" });
  });
  it("só identificadores (metadados e nome): título vazio, para a pessoa digitar", () => {
    const detector = new TitleDetector();
    assert.deepEqual(detector.detect({ title: `urn:uuid:${UUID}` }, `${MD5}.epub`), { value: "", confidence: "low" });
    assert.deepEqual(detector.detect({}, `${UUID}.epub`), { value: "", confidence: "low" });
    assert.deepEqual(detector.detect({ firstPageText: `${SHA1}\n` }, `${MD5}.epub`), { value: "", confidence: "low" });
  });
  it("na primeira página, pula linhas que são identificadores", () => {
    assert.deepEqual(new TitleDetector().detect({ firstPageText: `${MD5}\nO Alienista\npor Machado de Assis` }, `${MD5}.pdf`), { value: "O Alienista", confidence: "medium" });
  });
  it("formulário de importação: não pré-preenche nem desenha na capa um nome que é código, e pede o título em 4 idiomas", () => {
    const view = readFileSync("src/views/BookImportView.ts", "utf8");
    assert.match(view, /looksLikeIdentifier\(imported\.originalName\) \|\| looksLikeIdentifier\(imported\.suggestedTitle\) \? "" : imported\.suggestedTitle/);
    assert.match(view, /if \(!title\.value\) title\.value = suggested;/);
    assert.match(view, /this\.covers\.fromBookFile\(imported\.file, imported\.fileType, suggested\)/);
    assert.match(view, /detected\.title\.value \? tr\("import\.noteTitle"[^)]*\)[^:]*: tr\("import\.titleReview"\)/);
    // The title stays a required field: an empty one cannot be saved.
    assert.match(view, /input\.required = type !== "file"/);
    const screens = readFileSync("src/i18n/locales/screens.ts", "utf8"), pt = readFileSync("src/i18n/locales/pt-PT.ts", "utf8");
    assert.equal(screens.match(/"import\.titleReview": "[^"]+"/g)?.length, 3, "pt-BR, en-US, es");
    assert.equal(pt.match(/"import\.titleReview": "[^"]+"/g)?.length, 1, "pt-PT");
  });
});

describe("layout: títulos e autores longos quebram nas telas de detalhes e nos cartões", () => {
  it("só os títulos e autores dos detalhes e dos cartões; estantes, plaquinhas e capas intocadas", () => {
    const css = readFileSync("src/styles/components.css", "utf8");
    const rule = /([^{}]+)\{\s*overflow-wrap:\s*anywhere;\s*\}/.exec(css.slice(css.indexOf(".details-content { display: grid")));
    assert.ok(rule, "regra de quebra presente");
    const selectors = rule![1]!.split(",").map(value => value.trim()).filter(Boolean);
    assert.deepEqual(selectors.sort(), [".book-card__author", ".book-card__title", ".catalog-detail__copy .page-subtitle", ".catalog-detail__copy .page-title",
      ".details-content .page-subtitle", ".details-content .page-title"]);
    assert.match(css, /\.details-layout > \*, \.details-content \{ min-width: 0; \}/);
    assert.ok(!/shelf|plaque|book-3d|physical/.test(rule![1]!), "nada de estante, plaquinha ou livro 3D");
    // The approved plaque keeps its single line with an ellipsis.
    const physical = readFileSync("src/styles/book-physical.css", "utf8");
    assert.match(physical, /\.shelf-stage \.shelf-plaque__name\{min-width:0;overflow:hidden;text-overflow:ellipsis\}/);
  });
});

describe("downloads do Drive: falhas sem resposta ganham poucas tentativas a mais, sem novo crédito", () => {
  GoogleDriveLibraryService.RETRY_DELAYS_MS = [1, 1, 1, 1];
  GoogleDriveLibraryService.NO_ANSWER_EXTRA_DELAYS_MS = [1, 1];
  const PDF = new TextEncoder().encode("%PDF-1.7\n% test book body that is long enough");
  const file = (name: string, size: number): GoogleLibraryFile => ({ id: name.replace(/\W/g, ""), name, mimeType: "application/pdf", size: String(size) });
  const drive = (respond: (call: number) => Response | Promise<Response>) => {
    let call = 0;
    return new GoogleDriveLibraryService("", async () => respond(++call), "public-key", async () => null);
  };

  it("sem resposta (DOWNLOAD_CORS_FAILED) o tempo todo: 7 tentativas no total e depois falha", async () => {
    let calls = 0;
    await assert.rejects(drive(() => { calls++; throw new TypeError("Failed to fetch"); }).download(file("Livro.pdf", PDF.length), new AbortController().signal, () => undefined),
      (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_CORS_FAILED");
    assert.equal(calls, 7, "1 + 4 + 2");
  });
  it("o caso do Phoenix: 5 falhas sem resposta e a 6ª funciona - antes falharia", async () => {
    let calls = 0;
    const result = await drive(() => { calls++; if (calls <= 5) throw new TypeError("Failed to fetch"); return new Response(PDF); })
      .download(file("Livro.pdf", PDF.length), new AbortController().signal, () => undefined);
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), PDF);
    assert.equal(calls, 6);
  });
  it("respostas do Drive (429, página de erro) mantêm as 5 tentativas de antes", async () => {
    let calls = 0;
    await assert.rejects(drive(() => { calls++; return Response.json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, { status: 429 }); })
      .download(file("Livro.pdf", PDF.length), new AbortController().signal, () => undefined), (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_HTTP_429");
    assert.equal(calls, 5);
  });
  it("cancelado pela pessoa: nenhuma nova tentativa", async () => {
    let calls = 0; const controller = new AbortController();
    await assert.rejects(drive(() => { calls++; controller.abort(); throw new TypeError("Failed to fetch"); }).download(file("Livro.pdf", PDF.length), controller.signal, () => undefined));
    assert.equal(calls, 1);
  });
  it("recompensas preservadas: uma reserva por toque, antes do download; confirmação no sucesso, devolução na falha; o download não toca em créditos", () => {
    const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8"), service = readFileSync("src/external/GoogleDriveLibraryService.ts", "utf8");
    assert.equal(view.match(/RewardGate\.current\.hold\("download"\)/g)?.length, 1);
    const hold = view.indexOf('RewardGate.current.hold("download")'), commit = view.indexOf("void hold.commit()", hold), release = view.indexOf("void hold.release()", hold);
    assert.ok(hold > 0 && commit > hold && release > commit, "reserva → confirma no sucesso → devolve no erro");
    assert.doesNotMatch(service, /RewardGate|rewards\/|hold\(|holdIfAvailable/, "as tentativas nunca pedem crédito nem vídeo");
    assert.match(service, /NO_ANSWER_EXTRA_DELAYS_MS: readonly number\[\] = \[20_000, 30_000\]/);
    assert.match(service, /attempt: attempt \+ 1, ms: Date\.now\(\) - started/);
  });
});
