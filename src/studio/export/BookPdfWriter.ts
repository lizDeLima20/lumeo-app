import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { wrapText } from "../render/PageGeometry";

export interface BookChapterText { readonly title: string; readonly body: string }
export interface BookPdfInfo { readonly title: string; readonly author: string; readonly language: string }

/** A5 in points, with the margins of a paperback. */
export const BOOK_PDF = { width: 419.53, height: 595.28, margin: 52, bottom: 64, body: 11, heading: 18, leading: 1.45, paragraph: 6 } as const;

/**
 * A book as a real text PDF (selectable, searchable, light): the cover as the first page, then each
 * chapter from a new page, paragraphs wrapped to the page, page numbers. pdf-lib with the PDF's
 * standard Times fonts, so no font file ships with the app: they cover Portuguese and Spanish
 * (accents, ç, ñ, ¿¡, quotes, dashes). A character they lack becomes "?" instead of failing.
 */
export class BookPdfWriter {
  /** `illustrations`: full pages (JPEG) after the cover, before the chapters, shown whole on the page. */
  public async write(chapters: readonly BookChapterText[], cover: { jpeg: Uint8Array } | null, info: BookPdfInfo, illustrations: readonly { jpeg: Uint8Array }[] = []): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    pdf.setTitle(info.title); pdf.setAuthor(info.author); pdf.setLanguage(info.language); pdf.setCreator("Lumeo"); pdf.setProducer("Lumeo Studio");
    const body = await pdf.embedFont(StandardFonts.TimesRoman), heading = await pdf.embedFont(StandardFonts.TimesRomanBold);
    if (cover) {
      const image = await pdf.embedJpg(cover.jpeg), page = pdf.addPage([BOOK_PDF.width, BOOK_PDF.height]);
      const scale = Math.max(BOOK_PDF.width / image.width, BOOK_PDF.height / image.height), w = image.width * scale, h = image.height * scale;
      page.drawImage(image, { x: (BOOK_PDF.width - w) / 2, y: (BOOK_PDF.height - h) / 2, width: w, height: h });
    }
    for (const illustration of illustrations) {
      const image = await pdf.embedJpg(illustration.jpeg), page = pdf.addPage([BOOK_PDF.width, BOOK_PDF.height]);
      const scale = Math.min(BOOK_PDF.width / image.width, BOOK_PDF.height / image.height), w = image.width * scale, h = image.height * scale;
      page.drawImage(image, { x: (BOOK_PDF.width - w) / 2, y: (BOOK_PDF.height - h) / 2, width: w, height: h });
    }
    const width = BOOK_PDF.width - BOOK_PDF.margin * 2, line = BOOK_PDF.body * BOOK_PDF.leading, headLine = BOOK_PDF.heading * 1.25;
    let number = 0;
    for (const chapter of chapters) {
      let page = pdf.addPage([BOOK_PDF.width, BOOK_PDF.height]); number++;
      let y = BOOK_PDF.height - BOOK_PDF.margin;
      const footer = (): void => {
        const text = String(number), size = 9;
        page.drawText(text, { x: (BOOK_PDF.width - body.widthOfTextAtSize(text, size)) / 2, y: BOOK_PDF.bottom / 2, size, font: body, color: rgb(0.45, 0.43, 0.41) });
      };
      for (const text of wrapText(safe(chapter.title, heading), width, value => heading.widthOfTextAtSize(value, BOOK_PDF.heading))) {
        y -= headLine; page.drawText(text, { x: BOOK_PDF.margin, y, size: BOOK_PDF.heading, font: heading, color: rgb(0.11, 0.1, 0.09) });
      }
      y -= headLine * 0.8;
      const paragraphs = chapter.body.replace(/\r/g, "").split(/\n\s*\n/).map(item => item.trim()).filter(Boolean);
      for (const paragraph of paragraphs) {
        for (const text of wrapText(safe(paragraph, body), width, value => body.widthOfTextAtSize(value, BOOK_PDF.body))) {
          if (y - line < BOOK_PDF.bottom) { footer(); page = pdf.addPage([BOOK_PDF.width, BOOK_PDF.height]); number++; y = BOOK_PDF.height - BOOK_PDF.margin; }
          y -= line; page.drawText(text, { x: BOOK_PDF.margin, y, size: BOOK_PDF.body, font: body, color: rgb(0.11, 0.1, 0.09) });
        }
        y -= BOOK_PDF.paragraph;
      }
      footer();
    }
    return pdf.save({ useObjectStreams: true });
  }
}

/** The text with every character the font cannot draw replaced by "?" (checked once per character). */
export function safe(text: string, font: PDFFont): string {
  const known = new Map<string, boolean>();
  let out = "";
  for (const char of text.replace(/\t/g, "    ")) {
    if (char === "\n") { out += "\n"; continue; }
    let ok = known.get(char);
    if (ok === undefined) { try { font.encodeText(char); ok = true; } catch { ok = false; } known.set(char, ok); }
    out += ok ? char : "?";
  }
  return out;
}
