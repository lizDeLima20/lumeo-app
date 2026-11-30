import type { GoogleDriveLibraryEntry, GoogleDriveLibrarySource } from "../external/GoogleDriveLibraryRepository";

export interface AudiobookChapter {
  id: string; sourceId: string; fileId: string; name: string; title: string; mimeType: string; size?: string; modifiedTime?: string; resourceKey?: string;
  collection: string; volume?: string; folderPath: string[]; thumbnailUrl?: string; coverUrl?: string;
  /** Drive ids of the folders between the source and the file: the last one is the folder it is in. */
  folderIds?: string[];
  /** An MP3 added from the phone: the player reads this file and Drive is never involved. */
  localUri?: string;
  /** Drive had a thumbnail of this file itself (its own cover): worth asking for. */
  ownThumbnail?: boolean;
  /** Cover images of its folder and of each folder above it, nearest first (Drive file ids). */
  coverIds?: string[];
}
/** Where a collection stands: its chapters are listed, still being listed, the folder has no
 *  playable audio, or Drive refused or failed the listing. */
export type AudiobookCollectionStatus = "ready" | "syncing" | "empty" | "error";
/**
 * One LP: a Drive source or any folder inside it, with only the audio directly in that folder.
 * Folders form a tree through parentId/childIds (a source's LP has no parent); descendants holds
 * every chapter below it, for its cover, its count and deleting the whole source.
 */
export interface AudiobookCollection { id: string; title: string; chapters: AudiobookChapter[]; status?: AudiobookCollectionStatus; message?: string;
  parentId?: string | null; childIds?: string[]; depth?: number; descendants?: AudiobookChapter[];
  /** Cover images of this folder and of each folder above it, nearest first (Drive file ids). */
  coverIds?: string[]; }
export interface AudiobookSourceState { status: Exclude<AudiobookCollectionStatus, "ready" | "empty">; message?: string; }

export function isAudiobookSource(source: GoogleDriveLibrarySource): boolean { return source.contentType === "audiobook"; }
export function chapterFromEntry(entry: GoogleDriveLibraryEntry, source: GoogleDriveLibrarySource): AudiobookChapter {
  const path = entry.collectionPath ?? [], folderPath = entry.folderPath?.map(step => step.name) ?? path;
  // The source/root is the collection title; nested folders are volumes. This preserves all
  // Drive levels while keeping one listener-friendly collection card.
  const collection = source.name || source.driveName || "Audiolivro";
  return { id: `audio:${entry.sourceId}:${entry.fileId}`, sourceId: entry.sourceId, fileId: entry.fileId, name: entry.name,
    title: stripExtension(entry.title?.trim() || entry.name), mimeType: entry.mimeType, size: entry.size, modifiedTime: entry.modifiedTime,
    resourceKey: entry.resourceKey, collection, volume: folderPath.length ? folderPath.join(" › ") : undefined, folderPath, folderIds: entry.folderPath?.map(step => step.id) ?? [],
    thumbnailUrl: entry.thumbnailLink || entry.thumbnailUrl || undefined, coverUrl: entry.coverUrl, ownThumbnail: Boolean(entry.thumbnailLink) };
}
/**
 * The cover images a chapter (or folder) can take, nearest first: its own folder's, then each folder's
 * above it, up to the source's. `folderCovers` maps a Drive folder id to its cover image id (see
 * PersonalDriveLibraryService.audioCoverOf); a folder without one simply passes its parent's on.
 */
export function coverChain(sourceFolderId: string, folderIds: readonly string[], folderCovers: ReadonlyMap<string, string>): string[] {
  const chain: string[] = [];
  for (const id of [...folderIds].reverse().concat(sourceFolderId)) { const cover = folderCovers.get(id); if (cover && !chain.includes(cover)) chain.push(cover); }
  return chain;
}
/** The LP a folder gets: the source itself at its root, "source/folder" below it. */
export function folderCollectionId(sourceId: string, folderIds: readonly string[] = []): string {
  return folderIds.length ? `${sourceId}/${folderIds[folderIds.length - 1]}` : sourceId;
}
/** The LP whose list holds this chapter: the folder it is directly in. */
export function collectionIdOf(chapter: Pick<AudiobookChapter, "sourceId" | "folderIds">): string { return folderCollectionId(chapter.sourceId, chapter.folderIds); }

/**
 * One LP for every active Audiolivros source, in the order they were added, and one more for
 * every folder inside it, at any depth: each holds only the audio directly in it, so tracks of
 * different folders never mix. The list is flat - each source followed by its folders, depth
 * first, siblings in natural order - and the tree is in parentId/childIds. A source is shown from
 * the moment it is registered: while its folder is still being listed, when it has no playable
 * audio, or when Drive failed, its LP says so instead of the source silently missing from the shelf.
 */
export function collectionsFromDrive(sources: readonly GoogleDriveLibrarySource[], entries: readonly GoogleDriveLibraryEntry[],
  states: ReadonlyMap<string, AudiobookSourceState> = new Map(), folderCovers: ReadonlyMap<string, string> = new Map()): AudiobookCollection[] {
  // Covers known from the files too (each entry names its folder's cover), for listings made before folders kept theirs.
  const covers = new Map(folderCovers);
  for (const entry of entries) if (entry.coverDriveFileId && entry.contentType === "audiobook") { const folder = entry.parentFolderId ?? entry.folderPath?.at(-1)?.id; if (folder && !covers.has(folder)) covers.set(folder, entry.coverDriveFileId); }
  const audio = sources.filter(isAudiobookSource);
  const nodes = new Map<string, AudiobookCollection>(audio.map(source => [source.id, { id: source.id, title: source.name || source.driveName || "Audiolivro", chapters: [], parentId: null, childIds: [], depth: 0, descendants: [], coverIds: coverChain(source.folderId, [], covers) }]));
  const bySource = new Map(audio.map(source => [source.id, source]));
  for (const entry of entries) {
    const source = bySource.get(entry.sourceId); if (!source || entry.contentType !== "audiobook") continue;
    const steps = entry.folderPath ?? [], chapter = { ...chapterFromEntry(entry, source), coverIds: coverChain(source.folderId, steps.map(step => step.id), covers) };
    let node = nodes.get(source.id)!; node.descendants!.push(chapter);
    steps.forEach((step, index) => {
      const id = folderCollectionId(source.id, steps.slice(0, index + 1).map(value => value.id));
      let child = nodes.get(id);
      if (!child) { child = { id, title: step.name, chapters: [], parentId: node.id, childIds: [], depth: index + 1, descendants: [], coverIds: coverChain(source.folderId, steps.slice(0, index + 1).map(value => value.id), covers) }; nodes.set(id, child); node.childIds!.push(id); }
      child.descendants!.push(chapter); node = child;
    });
    node.chapters.push(chapter);
  }
  const byTitle = (a: string, b: string) => nodes.get(a)!.title.localeCompare(nodes.get(b)!.title, "pt-BR", { numeric: true, sensitivity: "base" });
  const ordered: AudiobookCollection[] = [];
  const visit = (id: string, state: AudiobookSourceState | undefined): void => {
    const node = nodes.get(id)!, chapters = [...node.chapters].sort(naturalChapterOrder), childIds = [...node.childIds!].sort(byTitle);
    // Chapters already listed stay playable while a later page is still being read.
    const status: AudiobookCollectionStatus = state?.status === "syncing" ? "syncing" : node.descendants!.length ? "ready" : state?.status === "error" ? "error" : "empty";
    ordered.push({ ...node, chapters, childIds, descendants: [...node.descendants!].sort(naturalChapterOrder), status, ...(state?.message ? { message: state.message } : {}) });
    for (const child of childIds) visit(child, state?.status === "syncing" ? state : undefined);
  };
  for (const source of audio) visit(source.id, states.get(source.id));
  return ordered;
}
export function naturalChapterOrder(a: Pick<AudiobookChapter, "volume" | "title" | "name">, b: Pick<AudiobookChapter, "volume" | "title" | "name">): number {
  return `${a.volume ?? ""}\u0000${a.title || a.name}`.localeCompare(`${b.volume ?? ""}\u0000${b.title || b.name}`, "pt-BR", { numeric: true, sensitivity: "base" });
}
export function stripExtension(value: string): string { return value.replace(/\.(mp3|m4a|m4b|aac|ogg|opus|wav|flac)$/i, ""); }
