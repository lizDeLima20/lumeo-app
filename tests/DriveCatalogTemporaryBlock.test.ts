import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { GoogleDriveAccessError, GoogleDriveLibraryService } from "../src/external/GoogleDriveLibraryService";
import { PublicGoogleDriveTransport } from "../src/external/PublicGoogleDriveTransport";
import { PersonalDriveLibraryService } from "../src/services/PersonalDriveLibraryService";

const FOLDER = GoogleDriveLibraryService.FOLDER;
const SORRY = `<html><head><title>Sorry...</title></head><body>automated queries</body></html>`;
const source = { id: "s", userId: "u", name: "Humor", driveName: "Humor", folderId: "root", folderUrl: "https://drive.google.com/drive/folders/root", contentType: "book" } as never;
const rootFiles = [{ id: "b", name: "books", mimeType: FOLDER }, { id: "c", name: "covers", mimeType: FOLDER }, { id: "j", name: "catalog.json", mimeType: "application/json" }];
const fake = (json: () => Promise<unknown>) => ({
  authorized: true, prepare: async () => undefined, connect: async () => undefined,
  metadata: async () => ({ id: "root", name: "Humor", mimeType: FOLDER }),
  listRaw: async (id: string) => ({ files: id === "root" ? rootFiles : id === "b" ? [{ id: "f1", name: "um.epub", mimeType: "application/epub+zip" }] : [{ id: "k1", name: "um.webp", mimeType: "image/webp" }] }),
  childNamed: async () => rootFiles[2], json,
});
const walk = async (json: () => Promise<unknown>) => {
  const checkpoints: Array<{ completed: boolean; queue: unknown[] }> = [], entries: Array<{ fromCatalog?: boolean; coverDriveFileId?: string; title?: string }> = [];
  const originalWarn = console.warn, originalInfo = console.info; console.warn = () => undefined; console.info = () => undefined;
  try {
    const outcome = await new PersonalDriveLibraryService(fake(json) as never).listProgressively(source, [], null, new AbortController().signal, async (batch, state) => { entries.push(...batch as never[]); checkpoints.push(state as never); }).then(() => null, error => error as Error);
    return { outcome, checkpoints, entries };
  } finally { console.warn = originalWarn; console.info = originalInfo; }
};

it("biblioteca Lumeo: catalog.json certo traz livro e capa", async () => {
  const { outcome, checkpoints, entries } = await walk(async () => [{ title: "Um", bookPath: "books/um.epub", coverPath: "covers/um.webp" }]);
  assert.equal(outcome, null); assert.equal(entries.length, 1); assert.equal(entries[0]!.title, "Um"); assert.equal(entries[0]!.fromCatalog, true); assert.equal(entries[0]!.coverDriveFileId, "k1");
  assert.equal(checkpoints.at(-1)!.completed, true);
});

for (const code of ["DRIVE_RATE_LIMITED", "DRIVE_CONNECTION_FAILED", "DRIVE_FOLDER_FORBIDDEN"] as const) {
  it(`${code} ao ler o catálogo não termina a pasta como vazia`, async () => {
    const { outcome, checkpoints, entries } = await walk(async () => { throw new GoogleDriveAccessError(code); });
    assert.equal((outcome as GoogleDriveAccessError).code, code); assert.equal(entries.length, 0);
    assert.ok(checkpoints.every(state => !state.completed), "nunca grava concluído"); assert.ok(checkpoints.at(-1)!.queue.length > 0, "a pasta continua na fila para retomar");
  });
}

it("catálogo realmente inválido continua não derrubando a pasta", async () => {
  const { outcome, checkpoints } = await walk(async () => { throw new Error("DRIVE_CATALOG_INVALID"); });
  assert.equal(outcome, null); assert.equal(checkpoints.at(-1)!.completed, true);
});

it("a página Sorry do Google vira limite temporário, não falta de permissão, e nunca pede login", async () => {
  const response = () => new Response(SORRY, { status: 403, headers: { "content-type": "text/html" } });
  assert.equal((await PublicGoogleDriveTransport.failure(response())).reason, "automatedQueries");
  assert.equal((await PublicGoogleDriveTransport.failure(new Response("<html>outro</html>", { status: 403 }))).reason, undefined, "outro 403 não muda");
  const originalWarn = console.warn, originalInfo = console.info; console.warn = () => undefined; console.info = () => undefined;
  try {
    const drive = new GoogleDriveLibraryService("", async () => response(), "chave", async () => null);
    await assert.rejects(drive.json({ id: "j", name: "catalog.json", mimeType: "application/json" } as never, new AbortController().signal), (error: GoogleDriveAccessError) => error.code === "DRIVE_RATE_LIMITED");
  } finally { console.warn = originalWarn; console.info = originalInfo; }
});

it("uma fonte concluída sem nenhum livro é relida ao abrir", () => {
  assert.match(readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8"), /\|\| \(state\?\.completed && cached\.length === 0\)\) await sync\(source\);/);
});
