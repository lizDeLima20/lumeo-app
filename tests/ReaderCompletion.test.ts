import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MIN_PAGE_TEXT, MIN_TEXT_PAGE_COVERAGE, pageTextCoverage, pdfTextReadable, readerModeForText } from "../src/reader/reflow/DocumentTypeDetector";
import { imageResumePage } from "../src/reader/LimaRecovery";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const typed = (...pages: number[]) => pages.map(page => ({ page, text: "Texto digitado de uma página inteira, bem mais de quarenta letras." }));
/** A stand-in PDF: how many pages, and the text each sampled page gives the detector. */
const pdf = (numPages: number, textPages: readonly number[]) => ({
  numPages,
  getPage: async (page: number) => ({ getTextContent: async () => ({ items: textPages.includes(page) ? typed(page).map(item => ({ str: item.text })) : [] }) }),
}) as unknown as Parameters<typeof pdfTextReadable>[0];

/* On the Infinix, "Boca do Inferno" (a PDF whose first page is typed and whose body is scanned) opened in
   the text reader as three leaves - the cover and page 1 split in two ("1A", "1B") - then said
   "Leitura concluída — 100%". The detector samples three pages; the body's image pages have no text.
   The book had a Lima (text) edition made at import, so the reader read that and never measured the PDF. */
describe("PDF com pouco texto: lido como páginas, nunca encurtado", () => {
  it("cobertura: a parte das páginas do PDF com texto de verdade (40 letras ou mais)", () => {
    assert.equal(pageTextCoverage(typed(1, 1, 1), 180), 1 / 180);
    assert.equal(pageTextCoverage(typed(1, 2, 3, 3, 4), 4), 1);
    assert.equal(pageTextCoverage([{ page: 2, text: "12" }, { page: 3, text: "eLivros" }], 2), 0, "número de página ou marca d'água não é texto");
    assert.equal(pageTextCoverage([], 0), 0);
    assert.equal(MIN_PAGE_TEXT, 40);
  });

  it("o caso do Infinix (só a página 1 tem texto) vai para as páginas como imagem; um livro de texto fica no texto", () => {
    assert.equal(readerModeForText("MIXED", pageTextCoverage(typed(1, 1), 180)), "IMAGE_BASED");
    assert.equal(readerModeForText("TEXT_BASED", pageTextCoverage(typed(...Array.from({ length: 95 }, (_, i) => i + 1)), 100)), "TEXT_BASED", "algumas páginas em branco não mudam nada");
    assert.equal(readerModeForText("TEXT_BASED", 0.5), "IMAGE_BASED", "metade das páginas sumiria");
    assert.equal(readerModeForText("IMAGE_BASED", 1), "IMAGE_BASED");
    assert.equal(MIN_TEXT_PAGE_COVERAGE, 0.8);
  });

  it("uma edição Lima já guardada só vale se o PDF for texto; o PDF de texto nem é relido página a página", async () => {
    let extracted = 0;
    const extract = async (document: Parameters<typeof pdfTextReadable>[0]) => { extracted++; return document.numPages === 180 ? typed(1) : typed(...Array.from({ length: 9 }, (_, i) => i + 1)); };
    assert.equal((await pdfTextReadable(pdf(180, [1]), extract)).readable, false, "Boca do Inferno: a página 1 digitada, o resto escaneado");
    assert.equal(extracted, 1);
    assert.equal((await pdfTextReadable(pdf(10, [1, 5, 10]), extract)).readable, true, "um livro de texto");
    assert.equal(extracted, 1, "sem extrair o texto do livro inteiro a cada abertura");
    assert.equal((await pdfTextReadable(pdf(10, []), extract)).readable, false, "escaneado");
    assert.equal((await pdfTextReadable(pdf(10, [1, 10]), extract)).readable, true, "misto com 90% de texto");
    assert.equal(extracted, 2);
  });

  it("a abertura aplica a regra antes de montar o texto; a importação não faz mais a edição Lima de um PDF assim", () => {
    const engine = read("src/reader/reflow/ReflowReaderEngine.ts"), view = read("src/views/ReaderView.ts"), manager = read("src/reader/ReaderManager.ts"), converter = read("src/lima/PdfToLimaConverter.ts");
    assert.match(engine, /const blocks=await new PdfTextExtractor\(\)\.extract\(pdf\);const coverage=pageTextCoverage\(blocks,pdf\.numPages\);type=readerModeForText\(detected,coverage\);NativeNetworkDiagnostics\.log\("READER_PDF_MODE",\{pages:pdf\.numPages,detected,coverage:[^}]+,mode:type\}\);if\(type==="IMAGE_BASED"\)return type;/);
    assert.match(view, /if\(type!=="IMAGE_BASED"\)\{/, "o caminho de imagens é o mesmo dos PDFs escaneados");
    assert.match(manager, /initialize\(imageResumePage\(restored\)\)/);
    assert.match(manager, /return lima&&book\.fileType==="pdf"&&!await ReaderManager\.pdfKeepsText\(blob\)\?null:lima;/);
    assert.match(converter, /if\(type!=="IMAGE_BASED"&&readerModeForText\(type,pageTextCoverage\(lines,pdf\.numPages\)\)==="IMAGE_BASED"\)throw new LimaLimitedConversionError\(/);
  });

  it("nas páginas como imagem, um lugar salvo pelo leitor de texto recomeça da página 1; uma página salva continua", () => {
    assert.equal(imageResumePage({ currentPage: 3, currentLocation: "lima:p-12:40" }), 1);
    assert.equal(imageResumePage({ currentPage: 3, currentLocation: "logical:900" }), 1);
    assert.equal(imageResumePage({ currentPage: 57, currentLocation: "57" }), 57);
    assert.equal(imageResumePage({ currentPage: 8, currentLocation: undefined }), 8);
    assert.equal(imageResumePage(null), 1);
  });
});

describe("Última página: nada de folha em branco, e a conclusão sempre anunciada", () => {
  it("embaixo da última página fica a folha final (o que a virada revela), com o mesmo papel e as mesmas palavras", () => {
    const view = read("src/views/ReaderView.ts"), css = read("src/styles/reader.css");
    assert.match(view, /if\(current===this\.reflow\.totalPages&&this\.reflowBook\)\{const end=this\.createElement\("article","reflow-sheet reflow-sheet--after reflow-sheet--end"\);/);
    assert.match(css, /\.page-turn--next\.reflow-sheet--current \+ \.reflow-sheet,/, "a virada já mostra a folha seguinte");
    assert.match(css, /\.reflow-sheet--end\{text-align:center;padding-top:32vh\}/);
  });

  it("a tela final anuncia a conclusão toda vez (releitura também) e oferece 'Compartilhar esta leitura'", () => {
    const view = read("src/views/ReaderView.ts"), progress = read("src/reader/ReadingProgressService.ts");
    assert.match(view, /done\.append\(title, text, closing, share\); finalPage\.append\(done\);\s*\/\/[^\n]*\n\s*announceReadingCompleted\(book\.id\);/);
    assert.match(progress, /export function announceReadingCompleted\(bookId: string\): void \{/);
    // The first finish still announces itself as before (progress persistence is unchanged).
    assert.match(progress, /if \(readingStatus === "finished" && book\.readingStatus !== "finished"\) globalThis\.dispatchEvent/);
  });
});
