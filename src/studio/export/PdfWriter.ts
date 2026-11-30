/** One page of the PDF: a JPEG drawn across the whole page. */
export interface PdfImagePage { readonly jpeg: Uint8Array; readonly width: number; readonly height: number }

export interface PdfInfo { readonly title: string; readonly author: string }

/**
 * A PDF made of JPEG pages (each page an image the size of the page), written by hand: the
 * format needs only a few objects for this, so no PDF library enters the app. Books and comics
 * are both drawn to JPEG pages by StudioRenderer first.
 *
 * Page size: `pageWidthPt` points wide (A5 = 420 pt), the height following each image's shape.
 */
export class PdfWriter {
  public constructor(private readonly pageWidthPt = 420) {}

  public write(pages: readonly PdfImagePage[], info: PdfInfo): Uint8Array {
    if (pages.length === 0) throw new Error("PDF_WITHOUT_PAGES");
    const encoder = new TextEncoder(), chunks: Uint8Array[] = [], offsets: number[] = [];
    let length = 0;
    const push = (part: Uint8Array | string): void => { const bytes = typeof part === "string" ? encoder.encode(part) : part; chunks.push(bytes); length += bytes.length; };
    // Objects: 1 catalog, 2 page tree, 3 info, then per page: page, content, image.
    const pageObject = (index: number): number => 4 + index * 3;
    const begin = (id: number): void => { offsets[id] = length; push(`${id} 0 obj\n`); };

    // The header, then a comment of high bytes: tells tools the file is binary.
    push("%PDF-1.4\n");
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    begin(1); push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    begin(2); push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${pageObject(index)} 0 R`).join(" ")}] >>\nendobj\n`);
    begin(3); push(`<< /Title ${pdfText(info.title)} /Author ${pdfText(info.author)} /Creator (Lumeo) /Producer (Lumeo Studio) >>\nendobj\n`);
    pages.forEach((page, index) => {
      const id = pageObject(index), width = this.pageWidthPt, height = round(this.pageWidthPt * page.height / page.width);
      const draw = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
      begin(id); push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>\nendobj\n`);
      begin(id + 1); push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream\nendobj\n`);
      begin(id + 2); push(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`);
      push(page.jpeg); push("\nendstream\nendobj\n");
    });
    const count = 4 + pages.length * 3, xref = length;
    push(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let id = 1; id < count; id++) push(`${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`);
    push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(length); let at = 0;
    for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
    return out;
  }
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** A PDF text string: plain ASCII escaped, anything else as UTF-16BE hex with its byte-order mark. */
export function pdfText(value: string): string {
  const clean = value.replace(/[\u0000-\u001f]/g, " ").slice(0, 300);
  if (/^[\x20-\x7e]*$/.test(clean)) return `(${clean.replace(/[\\()]/g, match => `\\${match}`)})`;
  let hex = "FEFF";
  for (let index = 0; index < clean.length; index++) hex += clean.charCodeAt(index).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}
