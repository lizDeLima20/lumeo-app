import assert from "node:assert/strict";
import { it } from "node:test";
import { comicDetailsTrail } from "../src/services/ComicDetailsTrail";

/* A collection may join several Drive folders ("HQs da Marvel" = root A + root B). Its breadcrumb starts
 * at the collection, not at a Drive folder, so the comic route must start at the comic's own source root. */
const crumbs = (...ids: string[]) => ids.map(id => ({ id, name: id }));

it("several roots: the comic's own path (source root ... file) gives folder and path", () => {
  const listing = { folderId: "issues", sourceRootId: "root-b", breadcrumb: crumbs("collection", "issues") };
  assert.deepEqual(comicDetailsTrail(["root-b", "series", "issues", "file-1"], listing), { folder: "issues", path: ["root-b", "series", "issues"] });
});

it("without the comic's path, the folder's source root replaces the collection's first breadcrumb", () => {
  const listing = { folderId: "issues", sourceRootId: "root-b", breadcrumb: crumbs("collection", "series", "issues") };
  assert.deepEqual(comicDetailsTrail(undefined, listing), { folder: "issues", path: ["root-b", "series", "issues"] });
});

it("a comic right in a source root: that root is folder and path", () => {
  assert.deepEqual(comicDetailsTrail(["root-a", "file-2"], { folderId: "root-a", sourceRootId: "root-a", breadcrumb: crumbs("collection") }), { folder: "root-a", path: ["root-a"] });
});

it("a single-root collection keeps the path it always had", () => {
  const listing = { folderId: "b", breadcrumb: crumbs("root", "a", "b") };
  assert.deepEqual(comicDetailsTrail(undefined, listing), { folder: "b", path: ["root", "a", "b"] });
  assert.deepEqual(comicDetailsTrail(["root", "a", "b", "file"], listing), { folder: "b", path: ["root", "a", "b"] });
});

it("a path with only the file, or nothing known, falls back to the listing", () => {
  assert.deepEqual(comicDetailsTrail(["file"], { folderId: "f", sourceRootId: "root-b", breadcrumb: crumbs("collection", "f") }), { folder: "f", path: ["root-b", "f"] });
  assert.deepEqual(comicDetailsTrail(undefined, { folderId: "f", breadcrumb: [] }), { folder: "f", path: [] });
});
