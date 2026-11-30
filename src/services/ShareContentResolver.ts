import type { AudiobookChapter } from "../audiobooks/AudiobookLibrary";
import { GoogleDriveLibraryRepository, type GoogleDriveLibraryEntry, type GoogleDriveLibrarySource } from "../external/GoogleDriveLibraryRepository";
import type { Book } from "../models/Book";
import type { ShareableContent, ShareOrigin } from "./ContentShare";

/** What the resolver reads; all of it is already on the device. */
export interface ShareContentSources {
  driveSources(): Promise<readonly GoogleDriveLibrarySource[]>;
  driveEntries(sourceId: string): Promise<readonly GoogleDriveLibraryEntry[]>;
  /** The shelf (genre) a book sits on: for Drive comics, the name of the folder they came from. */
  shelfName?(genreId: string): string | undefined;
}

/**
 * How a finished work can be shared, from where it came - nothing is assumed, nothing is rebuilt:
 *
 *  - from a Google Drive folder the person added: that folder's link, exactly as they added it
 *    (after their explicit authorization, in ShareSheet), or a recommendation of Lumeo;
 *  - from the phone: Android keeps no access to the original file after the import (the book picker
 *    hands the WebView only its content; audio is copied), so it cannot be sent from here - the sheet
 *    says so and offers the recommendation. Lumeo's own stored copy is never exported;
 *  - from the catalogue or a collection published by the server: the recommendation only.
 */
export class ShareContentResolver {
  public constructor(private readonly sources: ShareContentSources) {}

  public async book(book: Book): Promise<ShareableContent> {
    const kind = book.contentType === "comic" ? "comic" : "book";
    const driveFile = book.source === "google-drive" && !book.collectionId && book.catalogBookId?.startsWith("drive:") ? book.catalogBookId.slice("drive:".length) : null;
    const origin: ShareOrigin = driveFile ? "drive" : book.source === "device" ? "device" : "other";
    const folder = driveFile ? await this.folderOf(source => this.sources.driveEntries(source.id).then(entries => entries.some(entry => entry.fileId === driveFile))) : null;
    const title = workTitle(book.title, book.series ?? this.sources.shelfName?.(book.genreId));
    return { kind, id: book.id, title, cover: book.cover || undefined, origin, folder };
  }

  /** An audiobook: MP3s added from the phone, or a folder of the person's Google Drive. */
  public async audiobook(id: string, title: string, chapters: readonly AudiobookChapter[], cover?: string): Promise<ShareableContent> {
    const sourceId = chapters.find(chapter => !chapter.localUri)?.sourceId;
    const origin: ShareOrigin = sourceId ? "drive" : chapters.length ? "device" : "other";
    const folder = sourceId ? await this.folderOf(source => Promise.resolve(source.id === sourceId)) : null;
    return { kind: "audiobook", id, title, cover, origin, folder };
  }

  /** The folder link the person added, of the first of their sources that holds the work. */
  private async folderOf(holds: (source: GoogleDriveLibrarySource) => Promise<boolean>): Promise<{ url: string } | null> {
    const sources = await this.sources.driveSources().catch(() => [] as GoogleDriveLibrarySource[]);
    for (const source of sources) {
      if (!await holds(source).catch(() => false)) continue;
      try { return { url: GoogleDriveLibraryRepository.parse(source.folderUrl).folderUrl }; } catch { return null; }
    }
    return null;
  }
}

/** "Capítulo 02", "Volume 3", "#12", "05"... say nothing on their own. */
const GENERIC_TITLE = /^(?:(?:cap[ií]tulo|chapter|cap\.?|parte|part|vol(?:ume)?\.?|edi[cç][aã]o|issue|n[º°o]\.?|#)\s*)?\d+[a-z]?$/i;

/** The work's name as the recipient should read it: a generic file title ("Capítulo 02") gets the name
 *  of its collection or shelf in front ("A Maldição do Homem-Coisa — Capítulo 02"). */
export function workTitle(title: string, collection?: string): string {
  const clean = title.trim(), group = collection?.trim();
  if (!group || !GENERIC_TITLE.test(clean) || clean.toLowerCase().includes(group.toLowerCase())) return clean;
  return `${group} — ${clean}`;
}
