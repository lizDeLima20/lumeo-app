import type { LimaDocument } from "../lima/LimaDocument";
import type { Book } from "../models/Book";

interface LimaStore { get(bookId: string): Promise<LimaDocument | null | undefined>; }
type Prepare = (book: Book, file: File) => Promise<unknown>;

/**
 * The Lima document an EPUB is read from. If preparing it failed once (memory, the app closed
 * midway), it is prepared again now from the file already on the device - no new download and no
 * need to close and reopen Lumeo. A PDF without one is read from the file itself, so it is left as is.
 */
export async function limaForReading(book: Book, blob: Blob, documents: LimaStore | undefined, prepare: Prepare): Promise<LimaDocument | null> {
  const existing = await documents?.get(book.id) ?? null;
  if (existing || book.fileType !== "epub" || !documents) return existing;
  const file = blob instanceof File ? blob : new File([blob], book.fileName || `${book.id}.epub`, { type: "application/epub+zip" });
  await prepare(book, file).catch(() => undefined);
  return await documents.get(book.id) ?? null;
}

/** The page a reading of the PDF's pages (as images) resumes at. A place saved by the text reader
 *  ("lima:…", "logical:…") counts its own leaves, not the PDF's pages - a mostly scanned PDF once read
 *  as text ("Boca do Inferno") starts again from its first page; a saved page number is kept. */
export function imageResumePage(restored: { currentPage: number; currentLocation?: string } | null): number {
  if (!restored) return 1;
  return restored.currentLocation === undefined || /^\d+$/.test(restored.currentLocation) ? restored.currentPage : 1;
}
