import { strToU8, zipSync, type Zippable } from "fflate";

export interface ArchiveImage { readonly bytes: Uint8Array; readonly width: number; readonly height: number }

export interface WorkInfo {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  /** BCP 47, the language of the work (the app's language when it was exported). */
  readonly language: string;
  readonly modified: string;
}

export interface EpubChapter { readonly title: string; readonly body: string }

const xml = (value: string): string => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char] as string);
const pad = (index: number): string => String(index + 1).padStart(4, "0");
/** EPUB wants the modification date without milliseconds. */
const epubDate = (iso: string): string => `${new Date(iso).toISOString().slice(0, 19)}Z`;

/**
 * CBZ: the pages as numbered JPEGs and a ComicInfo.xml, the format every comic reader opens
 * (Lumeo's own included). Images are stored, not compressed again: JPEG is already compressed.
 */
export class CbzWriter {
  public write(pages: readonly ArchiveImage[], info: WorkInfo): Uint8Array {
    const files: Zippable = {};
    pages.forEach((page, index) => { files[`${pad(index)}.jpg`] = [page.bytes, { level: 0 }]; });
    files["ComicInfo.xml"] = strToU8(`<?xml version="1.0" encoding="utf-8"?>\n<ComicInfo xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n`
      + `  <Title>${xml(info.title)}</Title>\n  <Writer>${xml(info.author)}</Writer>\n  <PageCount>${pages.length}</PageCount>\n`
      + `  <LanguageISO>${xml(info.language.split("-")[0] ?? "pt")}</LanguageISO>\n  <Notes>Lumeo Studio</Notes>\n</ComicInfo>\n`);
    return zipSync(files);
  }
}

/**
 * EPUB 3. A book: its chapters as XHTML (reflowable text). A comic: one image page per XHTML
 * in a fixed layout, as comic EPUBs are made. The cover is the first image and the "cover-image".
 * The mimetype entry comes first and uncompressed, as the format requires.
 */
export class EpubWriter {
  /** `illustrations`: illustrated pages (title page, pictures), after the cover and before the chapters. */
  public book(chapters: readonly EpubChapter[], cover: ArchiveImage | null, info: WorkInfo, illustrations: readonly ArchiveImage[] = []): Uint8Array {
    const items: string[] = [], spine: string[] = [], nav: string[] = [], files: Zippable = this.base();
    if (cover) {
      files["OEBPS/images/cover.jpg"] = [cover.bytes, { level: 0 }];
      files["OEBPS/cover.xhtml"] = strToU8(this.page(info, "", `<img src="images/cover.jpg" alt="${xml(info.title)}" style="max-width:100%;max-height:100%"/>`, "text-align:center;margin:0"));
      items.push('<item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>', '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="cover"/>');
    }
    illustrations.forEach((image, index) => {
      const base = `illustration-${pad(index)}`;
      files[`OEBPS/images/${base}.jpg`] = [image.bytes, { level: 0 }];
      files[`OEBPS/${base}.xhtml`] = strToU8(this.page(info, "", `<img src="images/${base}.jpg" alt="" style="max-width:100%;max-height:100%"/>`, "text-align:center;margin:0"));
      items.push(`<item id="i-${base}" href="images/${base}.jpg" media-type="image/jpeg"/>`, `<item id="${base}" href="${base}.xhtml" media-type="application/xhtml+xml"/>`);
      spine.push(`<itemref idref="${base}"/>`);
    });
    chapters.forEach((chapter, index) => {
      const name = `chapter-${pad(index)}.xhtml`;
      const paragraphs = chapter.body.replace(/\r/g, "").split(/\n\s*\n/).map(block => block.trim()).filter(Boolean)
        .map(block => `<p>${block.split("\n").map(xml).join("<br/>")}</p>`).join("\n");
      files[`OEBPS/${name}`] = strToU8(this.page(info, chapter.title, `<h1>${xml(chapter.title)}</h1>\n${paragraphs}`));
      items.push(`<item id="c${index}" href="${name}" media-type="application/xhtml+xml"/>`); spine.push(`<itemref idref="c${index}"/>`);
      nav.push(`<li><a href="${name}">${xml(chapter.title)}</a></li>`);
    });
    return this.finish(files, info, items, spine, nav, false);
  }

  public comic(pages: readonly ArchiveImage[], cover: ArchiveImage | null, info: WorkInfo): Uint8Array {
    const items: string[] = [], spine: string[] = [], nav: string[] = [], files: Zippable = this.base();
    const all = cover ? [cover, ...pages] : [...pages];
    all.forEach((image, index) => {
      const isCover = Boolean(cover) && index === 0, base = isCover ? "cover" : `page-${pad(index - (cover ? 1 : 0))}`;
      files[`OEBPS/images/${base}.jpg`] = [image.bytes, { level: 0 }];
      files[`OEBPS/${base}.xhtml`] = strToU8(this.fixedPage(info, image, `images/${base}.jpg`));
      items.push(`<item id="i-${base}" href="images/${base}.jpg" media-type="image/jpeg"${isCover ? ' properties="cover-image"' : ""}/>`,
        `<item id="p-${base}" href="${base}.xhtml" media-type="application/xhtml+xml"/>`);
      spine.push(`<itemref idref="p-${base}"/>`);
      if (index === 0 || index === (cover ? 1 : 0)) nav.push(`<li><a href="${base}.xhtml">${xml(isCover ? info.title : "1")}</a></li>`);
    });
    return this.finish(files, info, items, spine, nav, true);
  }

  private base(): Zippable {
    return {
      mimetype: [strToU8("application/epub+zip"), { level: 0 }],
      "META-INF/container.xml": strToU8('<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n'),
    };
  }

  private finish(files: Zippable, info: WorkInfo, items: string[], spine: string[], nav: string[], fixed: boolean): Uint8Array {
    files["OEBPS/nav.xhtml"] = strToU8(`<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xml(info.language)}"><head><title>${xml(info.title)}</title></head><body><nav epub:type="toc"><ol>${nav.join("") || `<li><a href="${fixed ? "page-0001.xhtml" : "chapter-0001.xhtml"}">${xml(info.title)}</a></li>`}</ol></nav></body></html>\n`);
    files["OEBPS/content.opf"] = strToU8(`<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${xml(info.language)}">\n`
      + `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:${xml(info.id)}</dc:identifier><dc:title>${xml(info.title)}</dc:title>`
      + `<dc:creator>${xml(info.author)}</dc:creator><dc:language>${xml(info.language)}</dc:language><meta property="dcterms:modified">${epubDate(info.modified)}</meta>`
      + (fixed ? '<meta property="rendition:layout">pre-paginated</meta><meta property="rendition:spread">none</meta>' : "") + "</metadata>\n"
      + `<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items.join("")}</manifest>\n<spine>${spine.join("")}</spine>\n</package>\n`);
    return zipSync(files);
  }

  private page(info: WorkInfo, title: string, body: string, style = ""): string {
    return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" lang="${xml(info.language)}"><head><title>${xml(title || info.title)}</title></head><body${style ? ` style="${style}"` : ""}>${body}</body></html>\n`;
  }

  private fixedPage(info: WorkInfo, image: ArchiveImage, src: string): string {
    return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" lang="${xml(info.language)}"><head><title>${xml(info.title)}</title>`
      + `<meta name="viewport" content="width=${image.width}, height=${image.height}"/></head><body style="margin:0"><img src="${src}" alt="" style="width:${image.width}px;height:${image.height}px"/></body></html>\n`;
  }
}
