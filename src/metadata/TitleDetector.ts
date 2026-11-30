import type { DetectedValue, NativeBookMetadata } from "./MetadataTypes";

/**
 * Whether a "title" is really an identifier: an MD5/SHA hash, a UUID (also urn:uuid:), a long id mixing
 * letters and digits (a Drive file id) or a long run of digits (an ISBN, a timestamp) - with or without a
 * copy suffix such as " (1)" or "-2" and with or without the file extension. Files saved by some apps
 * and converters carry one as their name or as their EPUB dc:title, and it must never become the book's
 * title. Real titles have words: nothing with a space or a short word is ever taken for an identifier.
 */
export function looksLikeIdentifier(value: string): boolean {
  const text = value.trim().replace(/\.(pdf|epub|cbr|cbz)$/i, "").replace(/(?:\s*\(\d{1,3}\)|[ _.-]\d{1,3})$/, "").replace(/^urn:/i, "").replace(/^uuid:/i, "");
  if (!text || /\s/.test(text)) return false;
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(text)) return true;
  if (/^[0-9a-f]{16,}$/i.test(text) && /\d/.test(text)) return true;
  if (/^\d{10,}$/.test(text)) return true;
  // A long single token of letters and digits mixed (ids, not words): at least 3 of each, and no part
  // between "_" or "-" that is a word ("Naruto_Vol_01_Cap_001" is a name, not an id).
  if (text.split(/[_-]+/).some(part => /^[A-Za-z]{3,}$/.test(part))) return false;
  return /^[A-Za-z0-9_-]{20,}$/.test(text) && (text.match(/\d/g)?.length ?? 0) >= 3 && (text.match(/[A-Za-z]/g)?.length ?? 0) >= 3;
}

export class TitleDetector {
  /**
   * The book's title, best first: the file's own metadata, a line of its first page, its file name.
   * Identifiers are skipped at every step. When nothing but identifiers is found the title is left empty
   * (low confidence), for the person to type it on the import form, where the title is required.
   */
  public detect(metadata: NativeBookMetadata, filename: string): DetectedValue {
    const native = this.clean(metadata.title ?? ""); if (this.reliable(native)) return { value: native, confidence: "high" };
    const lines = this.lines(metadata.firstPageText ?? "").filter(line => !/^(por|autor(?:a)?\s*:)/i.test(line) && !looksLikeIdentifier(line));
    const candidate = lines.find(line => line.length >= 3 && line.length <= 100);
    if (candidate) return { value: this.titleCase(candidate), confidence: "medium" };
    const named = filename.replace(/\.(pdf|epub)$/i, "").replace(/[_-]+/g, " ").trim();
    if (looksLikeIdentifier(filename) || looksLikeIdentifier(named)) return { value: "", confidence: "low" };
    return { value: this.titleCase(named), confidence: "low" };
  }
  private reliable(value: string): boolean { return value.length >= 2 && !/^(untitled|sem título|microsoft word)/i.test(value) && !looksLikeIdentifier(value); }
  private clean(value: string): string { return value.replace(/\s+/g, " ").trim(); }
  private lines(text: string): string[] { return text.split(/\r?\n|\s{3,}/).map(line => this.clean(line)).filter(Boolean); }
  private titleCase(value: string): string { return value === value.toUpperCase() ? value.toLocaleLowerCase().replace(/(^|\s)\p{L}/gu, char => char.toLocaleUpperCase()) : value; }
}
