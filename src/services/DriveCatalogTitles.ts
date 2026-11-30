import type { GoogleDriveLibraryEntry } from "../external/GoogleDriveLibraryRepository";
import type { Book } from "../models/Book";
import { looksLikeCode, readableFileTitle } from "./PersonalDriveCatalogSource";
import { copyBook } from "./PersonalDriveImporter";

/**
 * The name people read for books of Lumeo-prepared Drive collections (books/ + covers/ + catalog.json).
 * Their files are stored as bk_<hash>.epub; the title is the catalog record's. Downloading used the
 * file's own name instead, so shelves, spines and the focused book showed "bk 9bfeb06…". Only the
 * displayed title changes here: the book id, its drive:<fileId> link, file, cover, cache and reading
 * progress stay as they are. Ordinary Drive folders (no catalog.json - Marvel and other comics) are
 * never touched: their entries are not fromCatalog.
 */
export function catalogDisplayTitle(entry: Pick<GoogleDriveLibraryEntry, "fromCatalog" | "title" | "name">): string | undefined {
  if (!entry.fromCatalog) return undefined;
  const declared = entry.title?.trim();
  if (declared && !looksLikeCode(declared)) return declared;
  // No usable title in catalog.json: a readable file name, when the file has one.
  return readableFileTitle(entry.name);
}

/** A stored title that is a storage name rather than a real one: an id or slug, or exactly what the
 *  file name gave on download. A title the person chose is never replaced. */
export function titleIsStorageName(title: string, fileName: string): boolean {
  const current = title.trim();
  if (!current || looksLikeCode(current)) return true;
  const stem = fileName.replace(/\.(pdf|epub|cbr|cbz)$/i, "");
  return [fileName, stem, stem.replace(/[_-]+/g, " ").trim(), stem.replace(/_+/g, " ").trim()].includes(current);
}

/** Downloaded catalog books still named by their file: the same books, with the catalog's title. */
export function retitledCatalogBooks(books: readonly Book[], entries: readonly GoogleDriveLibraryEntry[]): Book[] {
  const byFile = new Map(entries.filter(entry => entry.fromCatalog).map(entry => [`drive:${entry.fileId}`, entry]));
  const retitled: Book[] = [];
  for (const book of books) {
    const entry = book.catalogBookId ? byFile.get(book.catalogBookId) : undefined;
    const title = entry ? catalogDisplayTitle(entry) : undefined;
    if (!entry || !title || title === book.title || !titleIsStorageName(book.title, entry.name)) continue;
    retitled.push(copyBook(book, { title }));
  }
  return retitled;
}
