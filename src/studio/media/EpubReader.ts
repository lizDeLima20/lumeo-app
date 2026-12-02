import { unzipSync } from "fflate";

/** A chapter read from an EPUB: its title (the first heading, or none) and its text in paragraphs. */
export interface EpubChapter { readonly title: string; readonly body: string }
/** A picture of the EPUB, in reading order (comics and picture books are a picture per page). */
export interface EpubPicture { readonly name: string; readonly type: string; readonly bytes: Uint8Array }

interface ManifestItem { readonly id: string; readonly href: string; readonly type: string; readonly properties: string }

const IMAGE_TYPES = /^image\/(png|jpeg|jpg|webp|gif)$/i;

/**
 * An EPUB opened in the browser (it is a ZIP): the reading order from the package file (OPF), and
 * from it either the text of each chapter (the book editor's chapters) or the pictures of each page
 * (the comic editor's pages). No DOM is needed: the markup is read as text, so the same code runs
 * in the tests. Scripts, styles and anything that is not text or a picture are ignored.
 */
export class EpubReader {
  /** The most bytes taken out of the archive: a book is text and a few pictures. */
  public static readonly MAX_UNPACKED = 400 * 1024 * 1024;
  private readonly files: Record<string, Uint8Array>;
  private readonly root: string;
  private readonly manifest: ManifestItem[];
  private readonly spine: ManifestItem[];

  public constructor(bytes: Uint8Array) {
    let total = 0;
    this.files = unzipSync(bytes, { filter: file => { total += file.originalSize; return total <= EpubReader.MAX_UNPACKED; } });
    const container = this.text("META-INF/container.xml");
    const opfPath = container ? /full-path\s*=\s*"([^"]+)"/i.exec(container)?.[1] ?? null : null;
    const opfName = opfPath ?? Object.keys(this.files).find(name => name.toLowerCase().endsWith(".opf")) ?? null;
    const opf = opfName ? this.text(opfName) : null;
    if (!opfName || !opf) throw new Error("EPUB_INVALID");
    this.root = opfName.includes("/") ? opfName.slice(0, opfName.lastIndexOf("/") + 1) : "";
    this.manifest = [...opf.matchAll(/<item\b([^>]*)>/gi)].map(match => {
      const attr = (name: string): string => EpubReader.attribute(match[1]!, name);
      return { id: attr("id"), href: EpubReader.decode(attr("href")), type: attr("media-type").toLowerCase(), properties: attr("properties") };
    }).filter(item => item.id && item.href);
    const byId = new Map(this.manifest.map(item => [item.id, item]));
    this.spine = [...opf.matchAll(/<itemref\b([^>]*)>/gi)].map(match => byId.get(EpubReader.attribute(match[1]!, "idref"))).filter((item): item is ManifestItem => Boolean(item));
  }

  public static async open(file: Blob): Promise<EpubReader> { return new EpubReader(new Uint8Array(await file.arrayBuffer())); }

  /** The chapters in reading order: the table of contents page and empty pages are left out. */
  public chapters(): EpubChapter[] {
    const out: EpubChapter[] = [];
    for (const item of this.spine) {
      if (!/x?html/.test(item.type) || /\bnav\b/.test(item.properties)) continue;
      const markup = this.text(this.root + item.href);
      if (!markup) continue;
      const body = EpubReader.plainText(markup);
      if (!body.trim()) continue;
      const heading = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(EpubReader.bodyOf(markup))?.[1];
      const title = heading ? EpubReader.plainText(heading).replace(/\s+/g, " ").trim().slice(0, 300) : "";
      // The heading opens the body too: it is the chapter's title, not its first paragraph.
      const text = title && body.startsWith(title) ? body.slice(title.length).replace(/^\s+/, "") : body;
      if (text.trim() || title) out.push({ title, body: text });
    }
    return out;
  }

  /** The pictures of the pages, in reading order: each page's pictures, or, failing that, every picture of the book. */
  public pictures(): EpubPicture[] {
    const seen = new Set<string>(), out: EpubPicture[] = [];
    const add = (path: string): void => {
      const name = EpubReader.normalize(path);
      if (seen.has(name)) return;
      const bytes = this.files[name], type = this.manifest.find(item => EpubReader.normalize(this.root + item.href) === name)?.type ?? EpubReader.typeOf(name);
      if (!bytes || !IMAGE_TYPES.test(type)) return;
      seen.add(name); out.push({ name: name.split("/").pop() ?? name, type: type === "image/jpg" ? "image/jpeg" : type, bytes });
    };
    for (const item of this.spine) {
      const page = this.root + item.href;
      if (IMAGE_TYPES.test(item.type)) { add(page); continue; }
      const markup = this.text(page);
      if (!markup) continue;
      const folder = page.includes("/") ? page.slice(0, page.lastIndexOf("/") + 1) : "";
      for (const match of markup.matchAll(/<(?:img|image)\b([^>]*)>/gi)) {
        const source = EpubReader.attribute(match[1]!, "src") || EpubReader.attribute(match[1]!, "xlink:href") || EpubReader.attribute(match[1]!, "href");
        if (source && !/^(https?:|data:)/i.test(source)) add(folder + EpubReader.decode(source.split("#")[0]!));
      }
    }
    if (!out.length) for (const item of this.manifest) if (IMAGE_TYPES.test(item.type)) add(this.root + item.href);
    return out;
  }

  private text(path: string): string | null {
    const bytes = this.files[EpubReader.normalize(path)];
    return bytes ? new TextDecoder("utf-8").decode(bytes) : null;
  }

  private static attribute(tag: string, name: string): string {
    const match = new RegExp(`(?:^|\\s)${name.replace(":", "\\:")}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
    return match ? (match[2] ?? match[3] ?? "") : "";
  }

  /** "a/b/../c.png" -> "a/c.png"; "%20" -> " ". */
  private static normalize(path: string): string {
    const parts: string[] = [];
    for (const part of path.replace(/\\/g, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop(); else parts.push(part);
    }
    return parts.join("/");
  }

  private static decode(value: string): string { try { return decodeURIComponent(value); } catch { return value; } }

  private static typeOf(name: string): string {
    const extension = name.toLowerCase().split(".").pop();
    return extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : extension === "gif" ? "image/gif" : extension === "jpg" || extension === "jpeg" ? "image/jpeg" : "";
  }

  private static bodyOf(markup: string): string { return /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(markup)?.[1] ?? markup; }

  /** The readable text of XHTML: paragraphs and headings on their own lines, entities decoded, nothing else. */
  public static plainText(markup: string): string {
    const body = EpubReader.bodyOf(markup)
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|blockquote|section|article|tr)>/gi, "\n\n")
      .replace(/<li\b[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, "");
    const decoded = body.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === "#") { const value = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10); return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : ""; }
      return ({ amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", laquo: "«", raquo: "»", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’" } as Record<string, string>)[code.toLowerCase()] ?? whole;
    });
    return decoded.split("\n").map(line => line.replace(/[ \t ]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
}
