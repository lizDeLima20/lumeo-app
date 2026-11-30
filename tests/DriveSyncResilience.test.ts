import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, mock } from "node:test";
import { GoogleDriveAccessError, GoogleDriveLibraryService, type GoogleLibraryFile } from "../src/external/GoogleDriveLibraryService";
import type { GoogleDriveLibraryEntry, GoogleDriveLibrarySyncState } from "../src/external/GoogleDriveLibraryRepository";
import { DriveNetworkLog, driveRequestKind } from "../src/diagnostics/DriveNetworkLog";
import { DiagnosticExporter } from "../src/diagnostics/DiagnosticExporter";
import { DriveLinkHolds } from "../src/services/DriveLinkHolds";
import { NO_HOLD } from "../src/monetization/RewardGate";
import { PersonalDriveLibraryService, UNREADABLE_FOLDER_ATTEMPTS, driveFailureKind } from "../src/services/PersonalDriveLibraryService";

/*
 * Wi-Fi and mobile data, any network: a request the network drops, that runs out of time, or that
 * Google refuses without a CORS header (seen by the WebView as a bare network error) never hides
 * books, never finishes a sync with folders unread and never costs a second video.
 */
const FOLDER = GoogleDriveLibraryService.FOLDER;
const source = { id: "s", userId: "u", name: "Romance", driveName: "Romance", folderId: "root", folderUrl: "https://drive.google.com/drive/folders/root", contentType: "book" } as never;
const ROOT: GoogleLibraryFile[] = [{ id: "b", name: "books", mimeType: FOLDER }, { id: "c", name: "covers", mimeType: FOLDER }, { id: "j", name: "catalog.json", mimeType: "application/json", size: "100", modifiedTime: "2026-11-01T00:00:00Z" }];
const BOOKS: GoogleLibraryFile[] = [{ id: "f1", name: "um.epub", mimeType: "application/epub+zip" }, { id: "f2", name: "dois.pdf", mimeType: "application/pdf" }];
const CATALOG = [{ title: "Um", bookPath: "books/um.epub", coverPath: "covers/um.webp" }, { title: "Dois", bookPath: "books/dois.pdf" }];
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

/** The real Drive service over a fake network: listings answer; catalog.json reads follow `content`. */
function realDrive(content: () => Response | Promise<Response>) {
  const calls = { content: 0 };
  const fetcher = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input)), path = url.pathname.replace("/drive/v3/", "");
    if (url.searchParams.get("alt") === "media") { calls.content++; return content(); }
    if (path.startsWith("files/")) return json({ id: path.slice(6), name: "Romance", mimeType: FOLDER });
    const parent = /'([^']+)' in parents/.exec(url.searchParams.get("q") ?? "")?.[1];
    const name = /name = '([^']+)'/.exec(url.searchParams.get("q") ?? "")?.[1];
    const files = parent === "root" ? ROOT : parent === "b" ? BOOKS : parent === "c" ? [{ id: "k1", name: "um.webp", mimeType: "image/webp" }] : [];
    return json({ files: name ? files.filter(file => file.name === name) : files });
  };
  return { drive: new GoogleDriveLibraryService("", fetcher as typeof fetch, "chave-de-teste", async () => null), calls };
}

async function quietly<T>(work: () => Promise<T>): Promise<T> {
  const warn = console.warn, info = console.info; console.warn = () => undefined; console.info = () => undefined;
  try { return await work(); } finally { console.warn = warn; console.info = info; }
}

/** Syncs as the app does: every stop is resumed later from the saved state. */
async function syncRuns(drive: GoogleDriveLibraryService | object, runs: number) {
  const entries: GoogleDriveLibraryEntry[] = [], states: GoogleDriveLibrarySyncState[] = [], errors: unknown[] = [], completed: boolean[] = [];
  let resume: GoogleDriveLibrarySyncState | null = null;
  for (let run = 0; run < runs && !resume?.completed; run++) {
    await quietly(() => new PersonalDriveLibraryService(drive as GoogleDriveLibraryService).listProgressively(source, [...entries], resume, new AbortController().signal, async (batch, state) => {
      entries.push(...batch); states.push(state); resume = state;
    }, { retryDelaysMs: [0, 0] })).catch(error => { errors.push(error); });
    completed.push(Boolean(resume?.completed));
  }
  return { entries, states, errors, completed };
}

describe("catalog.json on an unreliable network", () => {
  it("a catalog the WebView could not read (bare network error) is a connection failure: nothing hidden, nothing finished", async () => {
    let fail = true;
    const { drive } = realDrive(() => { if (fail) throw new TypeError("Failed to fetch"); return json(CATALOG); });
    const first = await syncRuns(drive, 1);
    assert.equal((first.errors[0] as GoogleDriveAccessError).code, "DRIVE_CONNECTION_FAILED");
    assert.deepEqual(first.completed, [false]);
    assert.ok(first.states.at(-1)!.queue.some(task => task.folderId === "root"), "the catalog folder is still queued");
    assert.equal(first.entries.length, 0, "no book listed as if the catalog were empty");
    fail = false;
    const resumed = await quietly(async () => {
      const entries: GoogleDriveLibraryEntry[] = []; let final: GoogleDriveLibrarySyncState | null = null;
      await new PersonalDriveLibraryService(drive).listProgressively(source, [], first.states.at(-1)!, new AbortController().signal, async (batch, state) => { entries.push(...batch); final = state; });
      return { entries, final: final as GoogleDriveLibrarySyncState | null };
    });
    assert.equal(resumed.final!.completed, true);
    assert.deepEqual(resumed.entries.map(entry => entry.title).sort(), ["Dois", "Um"], "the books come with their catalog titles");
  });

  it("a catalog read that runs out of time is a connection failure, never 'cancelled'", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const drive = new GoogleDriveLibraryService("", ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        const stop = () => reject(new DOMException("aborted", "AbortError"));
        if (init?.signal?.aborted) stop(); else init?.signal?.addEventListener("abort", stop);
      })) as typeof fetch, "chave-de-teste", async () => null);
      const reading = quietly(() => drive.json(ROOT[2]!, new AbortController().signal));
      await new Promise(resolve => setImmediate(resolve));
      mock.timers.tick(120_000);
      await assert.rejects(reading, (error: GoogleDriveAccessError) => error.code === "DRIVE_CONNECTION_FAILED");
    } finally { mock.timers.reset(); }
  });

  it("the person cancelling is still a cancellation", async () => {
    const controller = new AbortController();
    const drive = new GoogleDriveLibraryService("", ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const stop = () => reject(new DOMException("aborted", "AbortError"));
      if (init?.signal?.aborted) stop(); else init?.signal?.addEventListener("abort", stop);
    })) as typeof fetch, "chave-de-teste", async () => null);
    const reading = quietly(() => drive.json(ROOT[2]!, controller.signal));
    controller.abort();
    await assert.rejects(reading, (error: Error) => error.name === "AbortError");
  });

  it("a catalog that is not a catalog lists the books by file name instead of hiding them", async () => {
    const { drive } = realDrive(() => new Response("{ não é json", { status: 200 }));
    const { entries, completed } = await syncRuns(drive, 1);
    assert.deepEqual(completed, [true]);
    assert.deepEqual(entries.map(entry => entry.name).sort(), ["dois.pdf", "um.epub"]);
  });

  it("catalog.json is downloaded once per sync, not once for its records and again for its books", async () => {
    const { drive, calls } = realDrive(() => json(CATALOG));
    const { entries, completed } = await syncRuns(drive, 1);
    assert.deepEqual(completed, [true]); assert.equal(entries.length, 2);
    assert.equal(calls.content, 1);
  });

  it("a catalog Drive keeps refusing is tried in later syncs, then its books are listed by name", async () => {
    const { drive, calls } = realDrive(() => json({ error: { code: 404, errors: [{ reason: "notFound" }], message: "x" } }, 404));
    const { entries, completed, errors } = await syncRuns(drive, UNREADABLE_FOLDER_ATTEMPTS);
    assert.deepEqual(completed, [false, false, true]);
    assert.ok(errors.every(error => (error as GoogleDriveAccessError).code === "DRIVE_ITEM_NOT_FOUND"));
    assert.deepEqual(entries.map(entry => entry.name).sort(), ["dois.pdf", "um.epub"]);
    assert.equal(calls.content, UNREADABLE_FOLDER_ATTEMPTS, "one read per sync, never a burst");
  });

  it("Google's temporary limit stops the sync at once, without more requests into the same refusal", async () => {
    const { drive, calls } = realDrive(() => json({ error: { code: 429, errors: [{ reason: "rateLimitExceeded" }], message: "x" } }, 429));
    const { errors, completed, states } = await syncRuns(drive, 1);
    assert.equal((errors[0] as GoogleDriveAccessError).code, "DRIVE_RATE_LIMITED");
    assert.deepEqual(completed, [false]); assert.equal(calls.content, 1);
    assert.ok(states.at(-1)!.queue.length > 0);
  });
});

describe("what a failure means", () => {
  const signal = new AbortController().signal;
  it("only Drive's own refusal or a broken catalog is final; everything else is read again", () => {
    assert.equal(driveFailureKind(new GoogleDriveAccessError("DRIVE_FOLDER_FORBIDDEN"), signal), "unreadable");
    assert.equal(driveFailureKind(new GoogleDriveAccessError("DRIVE_ITEM_NOT_FOUND"), signal), "unreadable");
    assert.equal(driveFailureKind(new Error("DRIVE_LINK_NOT_FOLDER"), signal), "unreadable");
    assert.equal(driveFailureKind(new Error("DRIVE_CATALOG_INVALID"), signal), "invalid");
    for (const code of ["DRIVE_CONNECTION_FAILED", "DRIVE_RATE_LIMITED", "DRIVE_PUBLIC_KEY_REJECTED", "DRIVE_ACCOUNT_NOT_AUTHORIZED"] as const) assert.equal(driveFailureKind(new GoogleDriveAccessError(code), signal), "retry", code);
    assert.equal(driveFailureKind(new TypeError("Failed to fetch"), signal), "retry");
    assert.equal(driveFailureKind(new Error("algo novo"), signal), "retry");
    const cancelled = new AbortController(); cancelled.abort();
    assert.equal(driveFailureKind(new GoogleDriveAccessError("DRIVE_FOLDER_FORBIDDEN"), cancelled.signal), "cancelled");
  });
});

describe("the video watched for a new link", () => {
  const hold = () => { const calls = { commit: 0, release: 0 }; return { calls, hold: { commit: async () => { calls.commit++; }, release: async () => { calls.release++; } } }; };

  it("a dropped connection neither spends nor gives it back; the folder read later spends it once", async () => {
    const holds = new DriveLinkHolds(), { calls, hold: value } = hold();
    holds.add("novo", value);
    assert.ok(holds.has("novo"), "kept while the folder waits to be read");
    await holds.read("novo"); await holds.read("novo");
    assert.deepEqual(calls, { commit: 1, release: 0 });
    assert.equal(await holds.refused("novo"), false, "already settled: the link is not taken out");
  });

  it("Drive refusing the folder gives it back once and takes the link out", async () => {
    const holds = new DriveLinkHolds(), { calls, hold: value } = hold();
    holds.add("novo", value);
    assert.equal(await holds.refused("novo"), true); assert.equal(await holds.refused("novo"), false);
    await holds.read("novo");
    assert.deepEqual(calls, { commit: 0, release: 1 });
  });

  it("without a video (Premium, or no ads in the build) nothing is held", () => {
    const holds = new DriveLinkHolds(); holds.add("novo", NO_HOLD);
    assert.equal(holds.has("novo"), false);
  });

  it("the screen takes a link out only when Drive refused it before it was ever read", () => {
    const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
    assert.match(view, /if \(kind === "unreadable" && !readable && linkHolds\.has\(source\.id\)\) \{ await refuseLink\(source\);/);
    assert.match(view, /if \(!readable\) \{ readable = true; void linkHolds\.read\(source\.id\); \}/);
    assert.doesNotMatch(view, /lastSyncFailed/, "a failed sync no longer removes the link it was reading");
    assert.match(view, /for \(const id of linkHolds\.ids\(\)\)/, "a link interrupted by the startup syncs is read afterwards");
    assert.match(view, /if \(notice && section\.isConnected\) \{ lastSource = notice\.source; status\.textContent = notice\.text; retry\.classList\.remove\("is-hidden"\); \}/, "a source left pending is still announced after the other sources sync");
  });
});

describe("Phase 0: Drive network diagnostic", () => {
  it("names requests without any id and keeps only safe reasons", () => {
    assert.equal(driveRequestKind("files/1AbC_d-9?alt=media&supportsAllDrives=true"), "content");
    assert.equal(driveRequestKind("files?q=%27x%27+in+parents"), "list");
    assert.equal(driveRequestKind("files/1AbC?fields=id,name"), "metadata");
    DriveNetworkLog.clear();
    DriveNetworkLog.record({ request: "content", transport: "public", outcome: "http", status: 403, reason: "automatedQueries", ms: 812.4 });
    DriveNetworkLog.record({ request: "list", transport: "public", outcome: "http", status: 403, reason: "uma mensagem com /files/1AbC", ms: 3 });
    DriveNetworkLog.record({ request: "list", transport: "public", outcome: "ok", status: 200, ms: 90 });
    const report = DriveNetworkLog.report();
    assert.deepEqual(report.failures.map(event => event.reason), ["automatedQueries", null]);
    assert.equal(report.counts.ok, 1); assert.equal(report.counts.http, 2); assert.equal(report.failures[0]!.ms, 812);
    const text = new DiagnosticExporter().export({ versions: {} as never, connectivity: "ONLINE", storage: {} as never, persistent: false, drive: report, network: { transport: "wifi", validated: true, ipv6: false, privateDns: "off" } });
    assert.doesNotMatch(text, /1AbC|chave|Bearer/);
    assert.match(text, /"transport": "wifi"/);
  });

  it("records what the WebView saw: a bare network error, a timeout or a refusal", async () => {
    DriveNetworkLog.clear();
    const { drive } = realDrive(() => { throw new TypeError("Failed to fetch"); });
    await quietly(() => drive.json(ROOT[2]!, new AbortController().signal)).catch(() => undefined);
    const { drive: refused } = realDrive(() => json({ error: { code: 429, errors: [{ reason: "rateLimitExceeded" }], message: "x" } }, 429));
    await quietly(() => refused.json(ROOT[2]!, new AbortController().signal)).catch(() => undefined);
    const failures = DriveNetworkLog.report().failures;
    assert.deepEqual(failures.map(event => [event.request, event.outcome, event.status, event.reason]), [["content", "network", null, null], ["content", "http", 429, "rateLimitExceeded"]]);
  });

  it("the copied diagnostic carries the network and the Drive requests", () => {
    const settings = readFileSync("src/views/SettingsView.ts", "utf8");
    assert.match(settings, /network:await NativeNetworkDiagnostics\.snapshot\(\),drive:DriveNetworkLog\.report\(\)/);
    const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/NetworkDiagnosticsPlugin.java", "utf8");
    assert.match(plugin, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.P\) \{\s*result\.put\("privateDns"/, "Private DNS is read only on Android 9+");
    assert.doesNotMatch(plugin, /getHostAddress|getSSID|getPrivateDnsServerName\(\)\)/, "no address or network name leaves the device");
    assert.match(readFileSync("android/app/src/main/java/com/lumeo/reader/MainActivity.java", "utf8"), /registerPlugin\(NetworkDiagnosticsPlugin\.class\)/);
  });
});

describe("Android 9 (and every Android before 13)", () => {
  it("opening a reading reminder never calls URLEncoder.encode(String, Charset), which only exists on Android 13", () => {
    const activity = readFileSync("android/app/src/main/java/com/lumeo/reader/MainActivity.java", "utf8");
    assert.doesNotMatch(activity, /URLEncoder\.encode\([^)]*StandardCharsets/);
    assert.match(activity, /"https:\/\/localhost\/reader\?id=" \+ Uri\.encode\(bookId\)/);
  });
});
