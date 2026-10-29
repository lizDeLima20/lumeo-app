import type { GoogleDriveLibraryEntry, GoogleDriveLibrarySource } from "../external/GoogleDriveLibraryRepository";
import { Genre } from "../models/Genre";
import type { Book } from "../models/Book";
import { ComicCollectionTrail, type TrailStep } from "../reader/comic/ComicCollectionTrail";

/** The shelf a file downloaded from a Drive link goes to, and where it sits below it. */
export interface DriveShelfTarget {
  /** The Drive folder the shelf stands for. */
  folderId: string;
  /** Its name in Drive, used when the shelf is created (the person may rename it later). */
  name: string;
  /** Root of the link first, the folder holding the file last (Book.collectionPath). */
  trail: TrailStep[];
}

/**
 * Where a file from a Drive link belongs on the library, by its folders - never by names typed
 * later, so a renamed shelf keeps receiving its folder's downloads:
 *   - each folder right below the link's folder is a shelf ("Marvel", "DC", "Mangá");
 *   - deeper folders are not new shelves: they are the rows inside it (arcs, volumes);
 *   - a file right in the link's folder goes to that folder's own shelf.
 * A link with ten folders gives ten shelves; a link with one main folder gives that one.
 *
 * Files listed from a Lumeo catalog (books/, covers/, catalog.json) return null: their genre is
 * the catalog's, exactly as before.
 */
export function driveShelfFor(entry: GoogleDriveLibraryEntry, source: Pick<GoogleDriveLibrarySource, "folderId" | "name" | "driveName">): DriveShelfTarget | null {
  if (entry.fromCatalog || entry.coverDriveFileId) return null;
  const root: TrailStep = { id: source.folderId, name: (source.driveName || source.name || entry.genre).trim() };
  const below = (entry.folderPath ?? []).filter(step => step.id && step.id !== root.id);
  const shelf = below[0] ?? root;
  return { folderId: shelf.id, name: shelf.name.trim() || root.name, trail: [root, ...below] };
}

/** The serialized trail stored on the book (see ComicCollectionTrail). */
export function driveShelfPath(target: DriveShelfTarget): string { return ComicCollectionTrail.fromBreadcrumb(target.trail).serialize(); }

export interface DriveShelfGenres { getAll(): Promise<Genre[]>; save(genre: Genre): Promise<void>; }

/**
 * The library shelf linked to a Drive folder: found by the folder's id (whatever it is called
 * now), else created with the folder's name. A shelf with that very name that is not linked to
 * any folder and holds only Drive downloads (the one older versions made for the whole link) is
 * taken over instead of having a second shelf with the same name; a shelf the person made for
 * other books is never taken.
 */
export function shelfForDriveFolder(genres: DriveShelfGenres, target: DriveShelfTarget, books: readonly Book[]): Promise<Genre> {
  // Downloads from one folder finish together: they wait for the same shelf instead of each
  // reading "no shelf yet" and creating its own.
  const pending = shelvesInFlight.get(genres) ?? new Map<string, Promise<Genre>>();
  shelvesInFlight.set(genres, pending);
  const running = pending.get(target.folderId);
  if (running) return running;
  const shelf = findOrCreateShelf(genres, target, books).finally(() => pending.delete(target.folderId));
  pending.set(target.folderId, shelf);
  return shelf;
}
const shelvesInFlight = new WeakMap<DriveShelfGenres, Map<string, Promise<Genre>>>();

async function findOrCreateShelf(genres: DriveShelfGenres, target: DriveShelfTarget, books: readonly Book[]): Promise<Genre> {
  const all = await genres.getAll();
  const linked = all.find(genre => genre.driveFolderId === target.folderId);
  if (linked) return linked;
  const adoptable = all.find(genre => !genre.driveFolderId && Genre.sameName(genre.name, target.name)
    && books.every(book => book.genreId !== genre.id || Boolean(book.catalogBookId?.startsWith("drive:"))));
  const genre = adoptable ? new Genre(adoptable.id, adoptable.name, adoptable.createdAt, adoptable.isDefault, target.folderId)
    : new Genre(crypto.randomUUID(), target.name || "Sem gênero", new Date(), false, target.folderId);
  await genres.save(genre);
  return genre;
}

/** A book downloaded from Drive that is still on the shelf older versions gave the whole link. */
export interface DriveShelfMove { book: Book; target: DriveShelfTarget; }

/**
 * Downloads made before shelves followed folders: each one still on the shelf named after the
 * whole link (the genre the importer used to give it) moves to its folder's shelf. A book the
 * person moved to another shelf, or already on a folder's shelf, stays where it is; catalog
 * books are not touched. Nothing is downloaded and no file changes - only the shelf and path.
 */
export function pendingDriveShelfMoves(books: readonly Book[], genres: readonly Genre[], sources: readonly GoogleDriveLibrarySource[], entries: readonly GoogleDriveLibraryEntry[]): DriveShelfMove[] {
  const sourceById = new Map(sources.map(source => [source.id, source]));
  const entryByFile = new Map<string, GoogleDriveLibraryEntry>();
  for (const entry of entries) if (sourceById.has(entry.sourceId) && !entryByFile.has(entry.fileId)) entryByFile.set(entry.fileId, entry);
  const genreById = new Map(genres.map(genre => [genre.id, genre]));
  const moves: DriveShelfMove[] = [];
  for (const book of books) {
    const fileId = book.catalogBookId?.startsWith("drive:") ? book.catalogBookId.slice("drive:".length) : null;
    const entry = fileId ? entryByFile.get(fileId) : undefined, genre = genreById.get(book.genreId);
    if (!entry || !genre || genre.driveFolderId) continue;
    if (!Genre.sameName(genre.name, entry.genre)) continue;
    const target = driveShelfFor(entry, sourceById.get(entry.sourceId)!);
    if (target) moves.push({ book, target });
  }
  return moves;
}
