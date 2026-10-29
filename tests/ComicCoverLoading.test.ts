import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ComicRangeError, bufferedComicReads, comicRangeReader } from "../src/services/DriveComicRange";
import { PersonalDriveCoverResolver } from "../src/services/PersonalDriveCoverResolver";
import type { GoogleDriveLibraryEntry } from "../src/external/GoogleDriveLibraryRepository";

/** A minimal stored (uncompressed) ZIP: enough for the ranged CBZ reader. */
function zip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder(), locals: Uint8Array[] = [], centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name), local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint32(18, file.data.length, true); lv.setUint32(22, file.data.length, true); lv.setUint16(26, name.length, true); local.set(name, 30);
    const central = new Uint8Array(46 + name.length), cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint32(20, file.data.length, true); cv.setUint32(24, file.data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); central.set(name, 46);
    locals.push(local, file.data); centrals.push(central); offset += local.length + file.data.length;
  }
  const directorySize = centrals.reduce((sum, value) => sum + value.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, directorySize, true); ev.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, end], out = new Uint8Array(parts.reduce((sum, value) => sum + value.length, 0));
  let at = 0; for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const archive = zip([{ name: "002.png", data: png }, { name: "001.png", data: png }]);
const comic = (id: string, name = `${id}.cbz`): GoogleDriveLibraryEntry => ({ sourceId: "s", fileId: id, name, mimeType: "application/x-cbz", genre: "HQs", contentType: "comic", thumbnailUrl: "", modifiedTime: "2014-06-04T14:00:12Z", size: String(archive.length), resourceKey: "0-key" });
const book = (id: string): GoogleDriveLibraryEntry => ({ sourceId: "s", fileId: id, name: `${id}.pdf`, mimeType: "application/pdf", genre: "Romance", thumbnailUrl: "", modifiedTime: "2024-01-01T00:00:00Z", size: "100" });
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

function nativeDrive(privateReady = false) {
  return {
    privateSessionReady: privateReady,
    range: async () => { throw new Error("o caminho do WebView não deve ser usado no Android"); },
    mediaAccess: async (privateSession = false) => ({
      headers: privateSession ? { Authorization: "Bearer t" } : { "x-goog-api-key": "k", "X-Android-Package": "com.lumeo.reader" },
      file: (file: { id: string; resourceKey?: string }) => ({ uri: `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media&supportsAllDrives=true`, headers: file.resourceKey ? { "X-Goog-Drive-Resource-Keys": `${file.id}/${file.resourceKey}` } : {} }),
    }),
  };
}

describe("capas de HQs: leitura nativa do arquivo no Drive", () => {
  it("no Android lê só o trecho pedido, com a chave pública, a identidade do app e a chave do recurso", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const read = comicRangeReader(nativeDrive() as never, true, async options => { calls.push({ url: options.url, headers: options.headers as Record<string, string> }); return { status: 206, data: base64(archive.slice(0, 8)), headers: {}, url: options.url }; }, async () => undefined);
    const bytes = await read({ id: "abc", resourceKey: "0-key" }, 0, 7, new AbortController().signal);
    assert.deepEqual([...bytes], [...archive.slice(0, 8)]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.headers.Range, "bytes=0-7");
    assert.equal(calls[0]!.headers["x-goog-api-key"], "k");
    assert.equal(calls[0]!.headers["X-Goog-Drive-Resource-Keys"], "abc/0-key");
    assert.match(calls[0]!.url, /alt=media/);
  });

  it("falha temporária (rede, 429, 5xx) tenta de novo um número limitado de vezes", async () => {
    let calls = 0; const waits: number[] = [];
    const flaky = comicRangeReader(nativeDrive() as never, true, async options => { calls++; if (calls < 3) return { status: calls === 1 ? 503 : 429, data: "", headers: {}, url: options.url }; return { status: 206, data: base64(png), headers: {}, url: options.url }; }, async ms => { waits.push(ms); });
    assert.equal((await flaky({ id: "a" }, 0, png.length - 1, new AbortController().signal)).length, png.length);
    assert.equal(calls, 3); assert.deepEqual(waits, [400, 1200]);
    let down = 0;
    const offline = comicRangeReader(nativeDrive() as never, true, async () => { down++; throw new Error("offline"); }, async () => undefined);
    await assert.rejects(offline({ id: "a" }, 0, 7, new AbortController().signal), (error: unknown) => error instanceof ComicRangeError && error.transient);
    assert.equal(down, 3, "três tentativas no total, sem laço infinito");
  });

  it("arquivo recusado pelo Drive não é repetido; link privado usa a sessão privada já aberta", async () => {
    let calls = 0;
    const refused = comicRangeReader(nativeDrive(false) as never, true, async options => { calls++; return { status: 404, data: "", headers: {}, url: options.url }; }, async () => undefined);
    await assert.rejects(refused({ id: "a" }, 0, 7, new AbortController().signal), (error: unknown) => error instanceof ComicRangeError && !error.transient && error.status === 404);
    assert.equal(calls, 1);
    const used: string[] = [];
    const privateLink = comicRangeReader(nativeDrive(true) as never, true, async options => { const auth = (options.headers as Record<string, string>).Authorization; used.push(auth ? "privado" : "público"); return auth ? { status: 206, data: base64(png), headers: {}, url: options.url } : { status: 403, data: base64(new TextEncoder().encode('{"error":{"errors":[{"reason":"forbidden"}]}}')), headers: {}, url: options.url }; }, async () => undefined);
    assert.equal((await privateLink({ id: "a" }, 0, 11, new AbortController().signal)).length, png.length);
    assert.deepEqual(used, ["público", "privado"]);
  });

  it("servidor que ignora o trecho e manda o arquivo inteiro é recusado", async () => {
    const whole = comicRangeReader(nativeDrive() as never, true, async options => ({ status: 200, data: base64(archive), headers: {}, url: options.url }), async () => undefined);
    await assert.rejects(whole({ id: "a" }, 0, 7, new AbortController().signal), /DRIVE_RANGE_UNSUPPORTED/);
  });

  it("bloqueio anti-robô na API: lê pelo endereço público de download, sem insistir na API", async () => {
    const sorry = "<html><body>We're sorry... but your computer or network may be sending automated queries.</body></html>";
    const hosts: string[] = [];
    const read = comicRangeReader(nativeDrive() as never, true, async options => {
      const host = new URL(options.url).host; hosts.push(host);
      return host === "www.googleapis.com" ? { status: 403, data: sorry, headers: { "Content-Type": "text/html" }, url: options.url } : { status: 206, data: base64(png), headers: { "Content-Type": "application/octet-stream" }, url: options.url };
    }, async () => undefined);
    assert.equal((await read({ id: "a", resourceKey: "0-k" }, 0, 11, new AbortController().signal)).length, png.length);
    assert.equal((await read({ id: "b" }, 0, 11, new AbortController().signal)).length, png.length);
    assert.deepEqual(hosts, ["www.googleapis.com", "drive.usercontent.google.com", "drive.usercontent.google.com"], "durante a pausa, nenhum pedido à API");
  });

  it("bloqueado também no endereço público: pausa tudo e volta depois, sem laço", async () => {
    let calls = 0, now = 1_000_000; const realNow = Date.now; Date.now = () => now;
    try {
      const sorry = "<html><body>We're sorry... but your computer or network may be sending automated queries.</body></html>";
      let blocked = true;
      const read = comicRangeReader(nativeDrive() as never, true, async options => { calls++; return blocked ? { status: 403, data: sorry, headers: {}, url: options.url } : { status: 206, data: base64(png), headers: {}, url: options.url }; }, async () => undefined);
      await assert.rejects(read({ id: "a" }, 0, 7, new AbortController().signal), (error: unknown) => error instanceof ComicRangeError && error.transient && error.message === "DRIVE_AUTOMATED_QUERY_BLOCK");
      assert.equal(calls, 2, "uma tentativa na API e uma no endereço público");
      await assert.rejects(read({ id: "b" }, 0, 7, new AbortController().signal), /DRIVE_PAUSED_AFTER_BLOCK/);
      assert.equal(calls, 2, "durante a pausa nenhum pedido sai");
      now += 2 * 60_000 + 1; blocked = false;
      assert.equal((await read({ id: "b" }, 0, 11, new AbortController().signal)).length, png.length);
    } finally { Date.now = realNow; }
  });

  it("página HTML no lugar do arquivo não vira capa", async () => {
    const read = comicRangeReader(nativeDrive() as never, true, async options => new URL(options.url).host === "www.googleapis.com"
      ? { status: 403, data: "<html>automated queries</html>", headers: {}, url: options.url }
      : { status: 200, data: "<html>sign in</html>", headers: { "content-type": "text/html; charset=utf-8" }, url: options.url }, async () => undefined);
    await assert.rejects(read({ id: "a" }, 0, 7, new AbortController().signal), /DRIVE_NOT_A_FILE/);
  });

  it("leituras pequenas da mesma HQ saem de blocos maiores, sem repetir o que já veio", async () => {
    const asked: string[] = [], file = new Uint8Array(2_000_000).map((_, index) => index % 251);
    const read = bufferedComicReads(async (start, end) => { asked.push(`${start}-${end}`); return file.slice(start, end + 1); }, file.length, 512 * 1024);
    assert.deepEqual([...await read(0, 7)], [...file.slice(0, 8)]);
    assert.deepEqual([...await read(100, 600)], [...file.slice(100, 601)]);
    assert.deepEqual([...await read(400_000, 400_029)], [...file.slice(400_000, 400_030)]);
    assert.deepEqual([...await read(1_999_990, 1_999_999)], [...file.slice(1_999_990)]);
    assert.deepEqual(asked, ["0-524287", "1999990-1999999"], "três leituras atendidas pelo primeiro bloco; nunca passa do fim do arquivo");
  });

  it("fora do Android continua o caminho de antes (drive.range)", async () => {
    const read = comicRangeReader({ ...nativeDrive(), range: async () => ({ bytes: png, total: null }) } as never, false);
    assert.equal((await read({ id: "a" }, 0, 11, new AbortController().signal)).length, png.length);
  });
});

function resolver(comicRange: (start: number, end: number) => Promise<Uint8Array>) {
  const ranges: string[] = [], comics: string[] = [];
  const value = new PersonalDriveCoverResolver({
    drive: { range: async (file, start, end) => { ranges.push(`${file.id}:${start}-${end}`); throw new Error("offline"); }, thumbnailLink: async () => null },
    cache: { get: async () => null, save: async () => undefined },
    localFile: async () => null, firstPage: async () => null, thumbnail: async blob => `data:${blob.type};base64,AAAA`,
    comicRange: async (file, start, end) => { comics.push(`${file.id}:${start}-${end}`); return comicRange(start, end); },
  });
  return { value, ranges, comics };
}

describe("capas de HQs: fila, falhas e nova tentativa", () => {
  it("a capa da HQ sai da primeira página lida pelo leitor nativo; o livro nunca usa esse leitor", async () => {
    const { value, ranges, comics } = resolver(async (start, end) => archive.slice(start, end + 1));
    assert.match((await value.resolve(comic("x")))!, /^data:image\/png/);
    assert.ok(comics.length >= 1 && comics.length <= 2 && comics.every(call => call.startsWith("x:")), `pedidos: ${comics.join(", ")}`);
    assert.equal(value.comicFailure(comic("x")), null);
    await value.resolve(book("livro"));
    assert.ok(comics.every(call => !call.startsWith("livro")), "livros não passam pelo leitor das HQs");
    assert.ok(ranges.every(call => !call.startsWith("x:")));
  });

  it("falha temporária fica marcada como temporária e o botão de recarregar tenta de novo na hora", async () => {
    let offline = true;
    const { value } = resolver(async (start, end) => { if (offline) throw new ComicRangeError("NETWORK", true); return archive.slice(start, end + 1); });
    assert.equal(await value.resolve(comic("y")), null);
    assert.equal(value.comicFailure(comic("y")), "transient");
    offline = false;
    assert.equal(await value.resolve(comic("y")), null, "não repete imediatamente sozinha");
    value.retryComic(comic("y"));
    assert.match((await value.resolve(comic("y")))!, /^data:image\/png/);
    assert.equal(value.comicFailure(comic("y")), null);
  });

  it("arquivo que não é ZIP nem RAR é uma falha definitiva, com estado claro", async () => {
    const { value } = resolver(async () => new TextEncoder().encode("<html>no"));
    assert.equal(await value.resolve(comic("z", "z.cbr")), null);
    assert.equal(value.comicFailure(comic("z", "z.cbr")), "permanent");
  });

  it("uma HQ não faz mais pedidos do que o limite: não prende um lugar da fila", async () => {
    let calls = 0;
    // A RAR whose headers never end: without the limit the walk would go on.
    const rar = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0, 0, 0x73, 0, 0, 13, 0]);
    const { value } = resolver(async (start, end) => { calls++; const out = new Uint8Array(end - start + 1); if (start === 0) out.set(rar.subarray(0, out.length)); else { out[2] = 0x7a; out[5] = 7; } return out; });
    assert.equal(await value.resolve({ ...comic("w", "w.cbr"), size: String(50 * 1024 * 1024) }), null);
    assert.ok(calls <= 81, `fez ${calls} pedidos`);
  });

  it("capas de HQs na tela passam à frente das que só estão perto; sem prioridade, a ordem é a de chegada", async () => {
    const order: string[] = []; let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const { value } = resolver(async (start, end) => { await gate; return archive.slice(start, end + 1); });
    const original = (value as unknown as { produce: (entry: GoogleDriveLibraryEntry, key: string) => Promise<string | null> }).produce.bind(value);
    (value as unknown as { produce: typeof original }).produce = async (entry, key) => { order.push(entry.fileId); return original(entry, key); };
    const jobs = ["a", "b", "c", "perto1", "perto2"].map(id => value.resolve(comic(id)));
    jobs.push(value.resolve(comic("na-tela"), undefined, false, true));
    await new Promise(resolve => setTimeout(resolve, 20));
    release(); await Promise.all(jobs);
    assert.deepEqual(order, ["a", "b", "c", "na-tela", "perto1", "perto2"]);
  });

  it("a tela das HQs liga o leitor nativo e mostra o estado de falha com recarregar", () => {
    const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
    assert.match(view, /comicRange: comicRangeReader\(drive\)/);
    assert.match(view, /comicCoverFailed\(coverFrame, \(\) => \{ this\.coverResolver\.retryComic\(entry\);/);
    assert.match(view, /if \(!comic\) \{ coverObserver\?\.unobserve\(card\); if \(url\) showRealCover\(url\); return; \}/, "livros: exatamente como antes");
  });
});
