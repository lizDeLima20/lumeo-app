import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FOLDER, kind, probe } from "./probe";

/* The web probe's rules against a simulated Drive (the same cases as DriveProbeWalkerTest.java). */
type Item = { name: string; mimeType: string; parent: string };
function drive(items: Record<string, Item>, granted?: Set<string>): typeof fetch {
  return (async (input: string, init?: RequestInit) => {
    const url = new URL(input), auth = (init?.headers as Record<string, string>).Authorization;
    if (auth !== "Bearer token") return new Response("", { status: 401 });
    const q = url.searchParams.get("q");
    if (q) {
      const parent = q.slice(1, q.indexOf("' in parents"));
      if (granted && !granted.has(parent)) return new Response("", { status: 404 });
      const files = Object.entries(items).filter(([id, item]) => item.parent === parent && (!granted || granted.has(id))).map(([id, item]) => ({ id, name: item.name, mimeType: item.mimeType }));
      return Response.json({ files });
    }
    const id = url.pathname.split("/").pop()!, item = items[id];
    if (!item || (granted && !granted.has(id))) return new Response("", { status: 404 });
    if (url.searchParams.get("alt") === "media") return new Response(new Uint8Array([80, 75, 3, 4]), { status: 206 });
    return Response.json({ id, name: item.name, mimeType: item.mimeType });
  }) as unknown as typeof fetch;
}
const LIBRARY: Record<string, Item> = {
  RootFolder0001: { name: "Biblioteca", mimeType: FOLDER, parent: "MyDrive" },
  BooksFolder001: { name: "Livros", mimeType: FOLDER, parent: "RootFolder0001" },
  Book000000001: { name: "Dom Casmurro.epub", mimeType: "application/epub+zip", parent: "BooksFolder001" },
  SeriesFolder01: { name: "Série", mimeType: FOLDER, parent: "BooksFolder001" },
  Comic00000001: { name: "Volume 1.cbz", mimeType: "application/zip", parent: "SeriesFolder01" },
  Audio00000001: { name: "Capítulo 1.mp3", mimeType: "audio/mpeg", parent: "RootFolder0001" },
};

describe("protótipo drive.file (web)", () => {
  it("token que alcança o conteúdo: pastas, subpastas e os 3 tipos lidos", async () => {
    const report = await probe(["RootFolder0001"], "token", drive(LIBRARY));
    assert.deepEqual([report.folders, report.maxDepth, report.files, report.readable], [3, 3, 3, 3]);
    assert.deepEqual(report.kinds, { audiolivro: 1, livro: 1, hq: 1 });
  });
  it("token que só alcança o item escolhido: o relatório mostra zero arquivos", async () => {
    const report = await probe(["RootFolder0001"], "token", drive(LIBRARY, new Set(["RootFolder0001"])));
    assert.deepEqual([report.folders, report.files], [1, 0]);
  });
  it("só contagens: nenhum nome ou id no relatório; ids inválidos ignorados", async () => {
    const text = JSON.stringify(await probe(["RootFolder0001", "../etc"], "token", drive(LIBRARY)));
    for (const secret of ["Dom Casmurro", "RootFolder0001", "Capítulo"]) assert.ok(!text.includes(secret), secret);
    assert.equal(kind("x.cbr", null), "hq");
  });
});
