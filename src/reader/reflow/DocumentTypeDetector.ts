import type { PDFDocumentProxy } from "pdfjs-dist";
export type DocumentType = "TEXT_BASED" | "IMAGE_BASED" | "MIXED";
export class DocumentTypeDetector {
  public async detect(document: PDFDocumentProxy): Promise<DocumentType> {
    const pages = [...new Set([1, Math.ceil(document.numPages / 2), document.numPages])]; const counts: number[] = [];
    for (const number of pages) { const content = await (await document.getPage(number)).getTextContent(); counts.push(content.items.reduce((sum, item) => sum + ("str" in item ? item.str.trim().length : 0), 0)); }
    const useful = counts.filter(count => count >= 40).length; if (useful === 0) return "IMAGE_BASED"; if (useful === counts.length) return "TEXT_BASED"; return "MIXED";
  }
}

/** Below this share of the PDF's pages carrying text, the reflowed (text) reader would lose pages. */
export const MIN_TEXT_PAGE_COVERAGE = 0.8;
/** A page "has text" with at least this many characters - the detector's own measure; a page number
 *  or a scanner's watermark alone does not make an image page readable as text. */
export const MIN_PAGE_TEXT = 40;

/**
 * The share of the PDF's pages whose text can be read as text. The detector samples only three
 * pages; a PDF whose first page is typed and whose body is scanned images (an "eLivros" edition like
 * "Boca do Inferno") was read as text - the image pages have none, so the reader showed the front page
 * split in parts ("1A", "1B") and then "Leitura concluída" for the whole book.
 */
export function pageTextCoverage(blocks: readonly { page: number; text: string }[], numPages: number): number {
  if (numPages <= 0) return 0;
  const chars = new Map<number, number>();
  for (const block of blocks) chars.set(block.page, (chars.get(block.page) ?? 0) + block.text.trim().length);
  let pages = 0;
  for (const count of chars.values()) if (count >= MIN_PAGE_TEXT) pages++;
  return pages / numPages;
}
/** Text reading only when it keeps (almost) every page; otherwise every page whole, as an image. */
export function readerModeForText(type: DocumentType, coverage: number): DocumentType {
  return type !== "IMAGE_BASED" && coverage < MIN_TEXT_PAGE_COVERAGE ? "IMAGE_BASED" : type;
}

/** What the check of a PDF found: whether its text keeps the book, and why (for the diagnostic log). */
export interface PdfTextCheck { readable: boolean; detected: DocumentType; pages: number; coverage: number | null; }

/**
 * Whether a PDF that already has a Lima (text) edition may be read from it. Editions made before the
 * coverage rule kept only the typed pages of a mostly scanned PDF, so a PDF the detector does not see
 * as all text is measured again, page by page; a text PDF is not re-read.
 */
export async function pdfTextReadable(document: PDFDocumentProxy, extract: (document: PDFDocumentProxy) => Promise<readonly { page: number; text: string }[]>): Promise<PdfTextCheck> {
  const detected = await new DocumentTypeDetector().detect(document), pages = document.numPages;
  if (detected !== "MIXED") return { readable: detected === "TEXT_BASED", detected, pages, coverage: null };
  const coverage = pageTextCoverage(await extract(document), pages);
  return { readable: readerModeForText(detected, coverage) !== "IMAGE_BASED", detected, pages, coverage };
}
