import type { DriveFolderEntry, DriveFolderListing } from "./DriveCollectionService";

/**
 * The folders that lead to a comic, from its Drive source root down to the folder holding it, for
 * the comic route (`folder` and `path`). A collection may join several Drive folders, so the
 * collection's first breadcrumb is not a real Drive folder there: the comic's own path, as the
 * server walked it (source root ... file), is used first. Without it, the listing's source root
 * takes the first breadcrumb's place, as when browsing folders (CollectionBrowserView).
 */
export function comicDetailsTrail(collectionPath: DriveFolderEntry["collectionPath"], listing: Pick<DriveFolderListing, "breadcrumb" | "sourceRootId" | "folderId">): { folder: string; path: string[] } {
  const trail = collectionPath && collectionPath.length > 1 ? collectionPath.slice(0, -1)
    : [listing.sourceRootId ?? listing.breadcrumb[0]?.id ?? "", ...listing.breadcrumb.slice(1).map(step => step.id)];
  const path = trail.filter(Boolean);
  return { folder: path[path.length - 1] ?? listing.folderId, path };
}
