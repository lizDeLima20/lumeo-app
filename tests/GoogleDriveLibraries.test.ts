import assert from "node:assert/strict";
import { it } from "node:test";
import { readFile } from "node:fs/promises";
import { GoogleDriveLibraryRepository } from "../src/external/GoogleDriveLibraryRepository";
import { GoogleDriveAccessError, GoogleDriveLibraryService } from "../src/external/GoogleDriveLibraryService";
import { AuthManager, type AuthSession } from "../src/services/AuthManager";
import { ApiError } from "../src/services/ApiClient";
import { AppState } from "../src/core/AppState";
import { BookDownloadError } from "../src/diagnostics/StartTelemetry";
import type { StorageAdapter } from "../src/services/StorageService";
class Memory implements StorageAdapter {
  private rows = new Map<string, unknown>();
  public async load<T>(key: string): Promise<T | null> { return this.rows.get(key) as T ?? null; }
  public async save<T>(key: string, value: T): Promise<void> { this.rows.set(key, value); }
  public async remove(key: string): Promise<void> { this.rows.delete(key); }
}
const url = "https://drive.google.com/drive/folders/folder_123";
it("sourcesCanBeCreatedWithoutGoogleConfigAndPersistPerUser", async () => {
  const storage = new Memory(), repo = new GoogleDriveLibraryRepository(storage, "u");
  await Promise.all([repo.save("Napoleon", url), repo.save("Mangás", url + "x")]);
  assert.equal((await new GoogleDriveLibraryRepository(storage, "u").all()).length, 2);
  assert.equal((await new GoogleDriveLibraryRepository(storage, "other").all()).length, 0);
});
it("renameEditDeleteSourceNeverDeletesBooks", async () => {
  const storage = new Memory(), repo = new GoogleDriveLibraryRepository(storage, "u");
  await storage.save("books", ["preserved"]);
  const source = await repo.save("Before", url);
  const edited = await repo.save("After", url + "new", source.id);
  assert.equal(edited.name, "After"); assert.equal(edited.folderId, "folder_123new"); assert.equal(edited.createdAt, source.createdAt);
  await repo.remove(source.id); assert.deepEqual(await repo.all(), []); assert.deepEqual(await storage.load("books"), ["preserved"]);
});
it("rejectsFileLinksAndHostSpoofingAndEmptyNames", async () => {
  const repo = new GoogleDriveLibraryRepository(new Memory(), "u");
  for (const invalid of ["https://drive.google.com/file/d/abc/view", "https://drive.google.com.evil.test/drive/folders/abc", "http://drive.google.com/drive/folders/abc", "https://user:pass@drive.google.com/drive/folders/abc"]) {
    await assert.rejects(repo.save("Name", invalid), /Insira um link válido de uma pasta do Google Drive/);
  }
  await assert.rejects(repo.save("  ", url));
  assert.equal(GoogleDriveLibraryRepository.parse(url + "?usp=sharing&resourcekey=safe-key").folderUrl, url + "?resourcekey=safe-key");
});
it("unconfiguredGoogleErrorsOnlyWhenOpeningNotWhenSaving", async () => {
  await new GoogleDriveLibraryRepository(new Memory(), "u").save("Works", url);
  await assert.rejects(new GoogleDriveLibraryService("").prepare(), /Google Drive ainda não está configurado/);
});
it("public Drive listing uses only the restricted API key and Android identity headers", async () => {
  const requests: Array<{ url: string; headers: Headers }> = [];
  const service = new GoogleDriveLibraryService("", async (input, init) => {
    requests.push({ url: String(input), headers: new Headers(init?.headers) });
    if (String(input).includes("fields=mimeType")) return Response.json({ mimeType: GoogleDriveLibraryService.FOLDER });
    return Response.json({ files: [{ id: "pdf", name: "public.pdf", mimeType: "application/pdf", resourceKey: "child-key" }] });
  }, "test-public-key", async () => ({ packageName: "com.lumeo.reader", sha1: Array.from({ length: 20 }, () => "AA").join(":") }));
  const result = await service.listRaw("public_folder", "root-key", new AbortController().signal);
  assert.equal(result.files[0]?.name, "public.pdf");
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.headers.get("x-goog-api-key"), "test-public-key");
    assert.equal(request.headers.get("authorization"), null);
    assert.equal(request.headers.get("x-android-package"), "com.lumeo.reader");
    assert.equal(request.headers.get("x-android-cert"), "AA".repeat(20));
    assert.equal(request.headers.get("x-goog-drive-resource-keys"), "public_folder/root-key");
  }
});
it("public Drive rejects a restricted key and rate limits without asking for OAuth", async () => {
  const keyRejected = new GoogleDriveLibraryService("", async () => Response.json({ error: { errors: [{ reason: "keyInvalid" }] } }, { status: 403 }), "test-public-key", async () => null);
  await assert.rejects(keyRejected.metadata("public_file", undefined, new AbortController().signal), (error: unknown) => error instanceof GoogleDriveAccessError && error.code === "DRIVE_PUBLIC_KEY_REJECTED");
  const limited = new GoogleDriveLibraryService("", async () => Response.json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, { status: 429 }), "test-public-key", async () => null);
  await assert.rejects(limited.metadata("public_file", undefined, new AbortController().signal), (error: unknown) => error instanceof GoogleDriveAccessError && error.code === "DRIVE_RATE_LIMITED");
});
it("a blocked public media request never opens the private Drive consent flow", async () => {
  const service = new GoogleDriveLibraryService("", async () => Response.json({ error: { errors: [{ reason: "insufficientFilePermissions" }] } }, { status: 403 }), "test-public-key", async () => null);
  await assert.rejects(service.download({ id: "blocked_public", name: "book.pdf", mimeType: "application/pdf", size: "10" }, new AbortController().signal, () => undefined),
    (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_HTTP_403");
});
it("audiobook download uses the same public Drive transport without private OAuth", async () => {
  const requests: Array<{ headers: Headers }> = [];
  const service = new GoogleDriveLibraryService("", async (_input, init) => { requests.push({ headers: new Headers(init?.headers) }); return new Response("audio", { headers: { "content-length": "5" } }); }, "test-public-key", async () => null);
  const file = await service.downloadAudio({ id: "audio_1", name: "chapter.mp3", mimeType: "audio/mpeg", size: "5" }, new AbortController().signal, () => undefined);
  assert.equal(await file.text(), "audio"); assert.equal(requests[0]?.headers.get("authorization"), null); assert.equal(requests[0]?.headers.get("x-goog-api-key"), "test-public-key");
});
it("native Android Drive preparation does not load browser OAuth", async () => {
  const source = await readFile("src/external/GoogleDriveLibraryService.ts", "utf8");
  assert.match(source, /NativeGoogleDriveAuthorization\.available \|\|/);
  assert.match(source, /must never load Google Identity Services in the embedded WebView/);
});
it("Drive service binds fetch through globalThis for Android WebView", async () => {
  const source = await readFile("src/external/GoogleDriveLibraryService.ts", "utf8");
  assert.match(source, /globalThis\.fetch\(input, init\)/);
});
it("mainImportKeepsOnlyLocalSourcesBecauseDriveUsesTheDedicatedShelf", async () => {
  const source = await readFile("src/views/BookImportView.ts", "utf8");
  assert.match(source, /sourceChoices.append\(device, comic\)/);
  assert.doesNotMatch(source, /sourceChoices.append\([^)]*drive/);
});
it("listTargetsSavedFolderAndDownloadIsDirectWithoutBackend", async () => {
  const calls: string[] = [];
  const service = new GoogleDriveLibraryService("test", async (input) => {
    const value = String(input); calls.push(value);
    if (value.includes("alt=media")) return new Response("%PDF-test");
    if (value.includes("fields=mimeType")) return Response.json({ mimeType: GoogleDriveLibraryService.FOLDER });
    return Response.json({ files: [{ id: "pdf", name: "book.pdf", mimeType: "application/pdf", size: "9" }, { id: "no", name: "notes.txt", mimeType: "text/plain" }], nextPageToken: "next" });
  });
  Object.assign(service, { token: "test-only", expires: Date.now() + 10000 });
  const signal = new AbortController().signal, list = await service.list("folder_123", undefined, signal);
  assert.equal(list.files.length, 1); assert.equal(list.nextPageToken, "next");
  assert.equal(await (await service.download(list.files[0]!, signal, () => undefined)).text(), "%PDF-test");
  assert.ok(calls.every(call => call.startsWith("https://www.googleapis.com/drive/v3/")));
  assert.equal(new URL(calls[1]!).searchParams.get("q"), "'folder_123' in parents and trashed=false");
});
it("sharedFileLinkReadsDriveMetadataBeforeValidatingAndDownloading", async () => {
  const calls: string[] = [];
  const service = new GoogleDriveLibraryService("test", async (input) => {
    calls.push(String(input));
    return Response.json({ id: "file_123456", name: "HQ.cbz", mimeType: "application/x-cbz", size: "42", resourceKey: "key" });
  });
  Object.assign(service, { token: "test-only", expires: Date.now() + 10_000 });
  const metadata = await service.metadata("file_123456", undefined, new AbortController().signal);
  assert.equal(metadata.name, "HQ.cbz");
  assert.match(calls[0]!, /fields=id,name,mimeType,size,modifiedTime,resourceKey/);
  assert.equal(calls[0]!.includes("alt=media"), false);
});
it("expiredSessionWithoutRefreshClearsWithoutRequest", async () => {
  const storage = new Memory(), state = new AppState(); let calls = 0;
  await storage.save<AuthSession>("auth-session", { user: { id: "u", email: "test@example.com" }, accessToken: "fake", refreshToken: "", expiresAt: 1 });
  const auth = new AuthManager({ post: async () => { calls++; }, setAccessToken: () => undefined } as never, storage as never, state);
  await auth.initialize(); assert.equal(calls, 0); assert.equal(state.authStatus, "unauthenticated"); assert.equal(await storage.load("auth-session"), null);
});
it("invalidRefresh400ClearsSessionWithoutThrowingIntoImportUI", async () => {
  const storage = new Memory(), state = new AppState(); let calls = 0;
  await storage.save<AuthSession>("auth-session", { user: { id: "u", email: "test@example.com" }, accessToken: "fake", refreshToken: "invalid-refresh-token", expiresAt: 1 });
  const auth = new AuthManager({ post: async () => { calls++; throw new ApiError(400, "INVALID", "invalid"); }, setAccessToken: () => undefined } as never, storage as never, state);
  await auth.initialize(); assert.equal(calls, 1); assert.equal(state.authStatus, "unauthenticated");
});
it("temporaryRefreshFailureRestoresOfflineSessionWithoutClearingIt", async () => {
  const storage = new Memory(), state = new AppState();
  const saved: AuthSession = { user: { id: "u", email: "test@example.com" }, accessToken: "fake", refreshToken: "valid-refresh-token", expiresAt: 1 };
  await storage.save<AuthSession>("auth-session", saved);
  const auth = new AuthManager({ post: async () => { throw new ApiError(503, "SUPABASE_UNAVAILABLE", "temporarily unavailable"); }, setAccessToken: () => undefined } as never, storage as never, state);
  await auth.initialize();
  assert.equal(state.authStatus, "OFFLINE_AUTHENTICATED");
  assert.deepEqual(await storage.load("auth-session"), saved);
});
it("short stale refresh token clears locally without calling the BFF", async () => {
  const storage = new Memory(), state = new AppState(); let calls = 0;
  await storage.save<AuthSession>("auth-session", { user: { id: "u", email: "test@example.com" }, accessToken: "fake", refreshToken: "short", expiresAt: 1 });
  await new AuthManager({ post: async () => { calls++; }, setAccessToken: () => undefined } as never, storage as never, state).initialize();
  assert.equal(calls, 0); assert.equal(state.authStatus, "unauthenticated");
});
it("validLocalSessionDoesNotRefresh", async () => {
  const storage = new Memory(), state = new AppState(); let calls = 0;
  await storage.save<AuthSession>("auth-session", { user: { id: "u", email: "test@example.com" }, accessToken: "fake", refreshToken: "", expiresAt: null });
  await new AuthManager({ post: async () => { calls++; }, setAccessToken: () => undefined } as never, storage as never, state).initialize();
  assert.equal(calls, 0); assert.equal(state.authStatus, "SESSION_RESTORED");
});

it("mobileCompatibleDownloadRetriesNetworkFailureAndNeverUsesChromeExtension", async () => {
  let calls = 0;
  const service = new GoogleDriveLibraryService("test", async () => {
    calls++;
    if (calls === 1) throw new TypeError("network temporarily unavailable");
    // An EPUB is a ZIP: it starts with "PK\x03\x04", which the download now checks before saving.
    return new Response("PK\u0003\u0004data");
  });
  Object.assign(service, { token: "test-only", expires: Date.now() + 10_000 });
  GoogleDriveLibraryService.RETRY_DELAYS_MS = [1, 1, 1, 1];
  const result = await service.download({ id: "book", name: "book.epub", mimeType: "application/epub+zip", size: "8" }, new AbortController().signal, () => undefined);
  assert.equal(await result.text(), "PK\u0003\u0004data"); assert.equal(calls, 2);
  const source = await readFile("src/external/GoogleDriveLibraryService.ts", "utf8");
  for (const forbidden of ["chrome.runtime", "chrome.downloads", "localhost:8765", "localhost:8766", "window.open", "location.href", "AbortSignal.any", "AbortSignal.timeout"]) assert.equal(source.includes(forbidden), false);
});

it("downloadMapsPermanentHttpFailuresAndPreventsDoubleClick", async () => {
  const service = new GoogleDriveLibraryService("test", async () => new Response("no", { status: 403 }));
  Object.assign(service, { token: "test-only", expires: Date.now() + 10_000 });
  const input = { id: "protected", name: "book.epub", mimeType: "application/epub+zip", size: "2" };
  await assert.rejects(service.download(input, new AbortController().signal, () => undefined), (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_HTTP_403" && error.status === 403 && !error.retryable);
  let release!: () => void;
  const pendingService = new GoogleDriveLibraryService("test", async () => { await new Promise<void>(resolve => { release = resolve; }); return new Response("PK\u0003\u0004"); });
  Object.assign(pendingService, { token: "test-only", expires: Date.now() + 10_000 });
  const pending = pendingService.download({ ...input, id: "same", size: "4" }, new AbortController().signal, () => undefined);
  await assert.rejects(pendingService.download({ ...input, id: "same", size: "2" }, new AbortController().signal, () => undefined), (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_ALREADY_RUNNING");
  release(); await pending;
});

it("startupFallbackIsReservedForAppStartAndLogsTechnicalFailure", async () => {
  const source = await readFile("src/errors/GlobalErrorHandler.ts", "utf8");
  assert.match(source, /showStartupFailure/); assert.match(source, /StartTelemetry\.failed/);
  assert.equal(source.includes("unhandledrejection\", () => this.showFallback"), false);
});

it("a tela Adicionar livro oferece somente dispositivo e HQ local", async () => {
  const view = await readFile("src/views/BookImportView.ts", "utf8");
  const row = /sourceChoices\.append\(([^)]*)\)/.exec(view);
  assert.ok(row, "nao achei a linha das origens");
  assert.deepEqual(row[1]!.split(",").map(part => part.trim()), ["device", "comic"]);
  assert.doesNotMatch(view, /Link de arquivo ou pasta do Google Drive/);
  assert.doesNotMatch(view, /Importar link do Google Drive/);
});

it("cadastrar uma biblioteca nao depende de estar logado", async () => {
  // um 400 em /auth/refresh derruba a sessao; registrar uma pasta do Drive nao tem
  // nada a ver com isso, e antes a modal abria num beco sem saida culpando o disco
  const storage = new Memory();
  const anonymous = new GoogleDriveLibraryRepository(storage, "");
  assert.deepEqual(await anonymous.all(), []);
  const saved = await anonymous.save("Napoleon Hill", "https://drive.google.com/drive/folders/1AbCdEfGhIjK");
  assert.equal(saved.userId, GoogleDriveLibraryRepository.deviceOwner);
  assert.equal(saved.folderId, "1AbCdEfGhIjK");
  assert.equal((await anonymous.all()).length, 1);
  // e o que e do usuario continua sendo dele
  const signedIn = new GoogleDriveLibraryRepository(storage, "user-1");
  assert.deepEqual(await signedIn.all(), []);
  await signedIn.save("Mangas", "https://drive.google.com/drive/folders/2ZzYyXxWw");
  assert.equal((await signedIn.all()).length, 1);
  assert.equal((await anonymous.all()).length, 1);
});
it("readsLargeCatalogsLikeRomanceAndAsksForBigPagesWhenListingCatalogFolders", async () => {
  // Romance: 4234 records with long descriptions, 8.5 MB - refused as "invalid" above 4 MB before.
  const records = Array.from({ length: 4234 }, (_, index) => ({ title: `Livro ${index}`, description: "x".repeat(2000), bookPath: `books/bk_${index}.epub` }));
  const calls: string[] = [];
  const service = new GoogleDriveLibraryService("test", async (input) => {
    const value = String(input); calls.push(value);
    if (value.includes("alt=media")) return new Response(JSON.stringify(records));
    if (value.includes("fields=mimeType")) return Response.json({ mimeType: GoogleDriveLibraryService.FOLDER });
    return Response.json({ files: [] });
  });
  Object.assign(service, { token: "test-only", expires: Date.now() + 10_000 });
  const signal = new AbortController().signal;
  assert.equal(((await service.json({ id: "cat", name: "catalog.json", mimeType: "application/json" }, signal)) as unknown[]).length, 4234);
  await service.listRaw("books_123", undefined, signal, undefined, 1000);
  assert.equal(new URL(calls.at(-1)!).searchParams.get("pageSize"), "1000");
  await service.listRaw("books_123", undefined, signal);
  assert.equal(new URL(calls.at(-1)!).searchParams.get("pageSize"), "100");
  const huge = new GoogleDriveLibraryService("test", async () => new Response(" ".repeat(GoogleDriveLibraryService.MAX_CATALOG_CHARS + 1)));
  Object.assign(huge, { token: "test-only", expires: Date.now() + 10_000 });
  await assert.rejects(huge.json({ id: "cat", name: "catalog.json", mimeType: "application/json" }, signal), /DRIVE_CATALOG_TOO_LARGE/);
});
