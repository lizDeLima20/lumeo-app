import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { comicImageDimensions } from "../src/reader/comic/ComicImageDimensions";
import { ComicPagePrefetchPlanner } from "../src/reader/comic/ComicPagePrefetchPlanner";
import { ComicReadingPace } from "../src/reader/comic/ComicReadingPace";
import { ComicSpreadMap } from "../src/reader/comic/ComicSpreadMap";
import { ComicConverter } from "../src/reader/comic/interaction/ComicConverter";

/* A warm phone made comic page turns slow: the balloons' preparation ran through every turn, the
   reader kept every page bitmap it had ever drawn, pages were resampled on the main thread, and
   opening a comic decoded eight whole pages to learn their shape. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const bytes = (...parts: Array<number[] | string>) => new Uint8Array(parts.flatMap(part => typeof part === "string" ? [...part].map(char => char.charCodeAt(0)) : part));
const be16 = (value: number) => [value >> 8 & 255, value & 255];
const le16 = (value: number) => [value & 255, value >> 8 & 255];
const le24 = (value: number) => [value & 255, value >> 8 & 255, value >> 16 & 255];
const le32 = (value: number) => [value & 255, value >> 8 & 255, value >> 16 & 255, value >>> 24 & 255];

/** A JPEG: SOI, a JFIF APP0, optionally an EXIF APP1 with an orientation, a DQT, then the frame. */
const jpeg = (width: number, height: number, options: { orientation?: number; frame?: number; motorola?: boolean } = {}) => {
  const app0 = [0xff, 0xe0, ...be16(16), ...bytes("JFIF", [0, 1, 1, 0, 0, 1, 0, 1, 0, 0])];
  let app1: number[] = [];
  if (options.orientation) {
    const little = !options.motorola, w16 = little ? le16 : be16, w32 = little ? le32 : (v: number) => [v >>> 24 & 255, v >> 16 & 255, v >> 8 & 255, v & 255];
    const tiff = [...bytes(little ? "II" : "MM"), ...w16(42), ...w32(8), ...w16(1), ...w16(0x0112), ...w16(3), ...w32(1), ...w16(options.orientation), 0, 0, ...w32(0)];
    const body = [...bytes("Exif", [0, 0]), ...tiff];
    app1 = [0xff, 0xe1, ...be16(body.length + 2), ...body];
  }
  const dqt = [0xff, 0xdb, ...be16(67), 0, ...new Array(64).fill(1)];
  const sof = [0xff, options.frame ?? 0xc0, ...be16(17), 8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...app0, ...app1, ...dqt, ...sof, 0xff, 0xda]);
};
const riff = (chunk: string, payload: number[]) => bytes("RIFF", le32(payload.length + 12), "WEBP", chunk, le32(payload.length), payload);

describe("Comic page sizes from the file header, without decoding the page", () => {
  it("JPEG: baseline and progressive frames, after JFIF and EXIF blocks", () => {
    assert.deepEqual(comicImageDimensions(jpeg(1988, 3056)), { width: 1988, height: 3056 });
    assert.deepEqual(comicImageDimensions(jpeg(2400, 1600, { frame: 0xc2 })), { width: 2400, height: 1600 });
    assert.deepEqual(comicImageDimensions(jpeg(1200, 1800, { orientation: 1 })), { width: 1200, height: 1800 });
    assert.deepEqual(comicImageDimensions(jpeg(1200, 1800, { orientation: 3, motorola: true })), { width: 1200, height: 1800 });
  });

  it("a JPEG the decoder would turn on its side is left to the decoder (the size would be swapped)", () => {
    for (const orientation of [5, 6, 7, 8]) assert.equal(comicImageDimensions(jpeg(1200, 1800, { orientation })), null);
    assert.equal(comicImageDimensions(jpeg(1200, 1800, { orientation: 6, motorola: true })), null);
  });

  it("PNG, including the app's own logo", () => {
    assert.deepEqual(comicImageDimensions(bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR", [0, 0, 7, 0x80, 0, 0, 0x0b, 0x40], [8, 6, 0, 0, 0])), { width: 1920, height: 2880 });
    assert.deepEqual(comicImageDimensions(new Uint8Array(readFileSync(new URL("../public/icons/lumeo-logo.png", import.meta.url)))), { width: 1254, height: 1254 });
  });

  it("WebP: lossy, lossless and extended", () => {
    assert.deepEqual(comicImageDimensions(riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(1600), ...le16(2400), 0, 0])), { width: 1600, height: 2400 });
    const bits = (1600 - 1) | (2400 - 1) << 14;
    assert.deepEqual(comicImageDimensions(riff("VP8L", [0x2f, ...le32(bits), 0, 0, 0, 0, 0])), { width: 1600, height: 2400 });
    assert.deepEqual(comicImageDimensions(riff("VP8X", [0x10, 0, 0, 0, ...le24(1599), ...le24(2399), 0, 0])), { width: 1600, height: 2400 });
    assert.equal(comicImageDimensions(riff("VP8X", [0x08, 0, 0, 0, ...le24(1599), ...le24(2399), 0, 0])), null, "with EXIF: decoded instead");
  });

  it("anything uncertain is null, and the page is decoded as before", () => {
    assert.equal(comicImageDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xda])), null);
    assert.equal(comicImageDimensions(jpeg(1200, 1800).subarray(0, 40)), null, "header cut before the frame");
    assert.equal(comicImageDimensions(bytes("GIF89a", [1, 0, 1, 0])), null);
    assert.equal(comicImageDimensions(jpeg(0, 1800)), null);
    const source = read("src/reader/comic/ComicArchiveSource.ts");
    assert.match(source, /comicImageDimensions\(new Uint8Array\(await image\.slice\(0, COMIC_HEADER_BYTES\)\.arrayBuffer\(\)\)\)/);
    assert.match(source, /if \(!size\) \{ const decoded = await createImageBitmap\(image\);/);
  });
});

describe("Archive pages are resampled off the main thread, at the size they are drawn", () => {
  it("decodes straight to the canvas size with the best resampler, and still draws on a white page", () => {
    const source = read("src/reader/comic/ComicArchiveSource.ts");
    assert.match(source, /createImageBitmap\(blob, \{ resizeWidth: width, resizeHeight: height, resizeQuality: "high" \}\)/);
    assert.match(source, /catch \{ return createImageBitmap\(blob\); \}/, "without resize support, as before");
    assert.match(source, /context\.fillStyle = "#fff"; context\.fillRect/);
    assert.match(source, /imageSmoothingQuality = "high";\s*context\.drawImage\(image, 0, 0, canvas\.width, canvas\.height\)/);
    // The aspect of the opening pages comes from the headers: no page is decoded to learn it.
    assert.doesNotMatch(source.slice(source.indexOf("public async aspect"), source.indexOf("private async size")), /createImageBitmap/);
  });
});

describe("Page bitmaps held by the reader stay bounded on a long read", () => {
  it("a 300-page read, one page at a time, never holds more than the pages a turn can show", () => {
    const planner = new ComicPagePrefetchPlanner();
    for (const mode of ["single", "spread"] as const) {
      const map = new ComicSpreadMap(300, mode), held = new Map<number, object>();
      let largest = 0;
      for (let position = map.positionOfPage(1); ; position++) {
        const page = map.pageOfPosition(position); if (page > 300 || map.rest(position).left === null && map.rest(position).right === null) break;
        const needed = map.neededPages(position), keep = planner.retained(page, 300, needed);
        for (const key of [...held.keys()]) if (!keep.has(key)) held.delete(key);
        for (const wanted of needed) held.set(wanted, {});
        for (const wanted of planner.order(page, 300)) held.set(wanted, {});
        largest = Math.max(largest, held.size);
        if (!map.plan(position, 1)) break;
      }
      assert.ok(largest <= (mode === "single" ? 3 : 8), `${mode}: ${largest} bitmaps at most`);
    }
    const view = read("src/views/ComicReaderView.ts");
    assert.match(view, /this\.releaseBitmaps\(needed\);\s*void this\.ensure\(needed\)/);
    assert.match(view, /const keep = this\.planner\.retained\(this\.currentPage, this\.totalPages, needed\);\s*for \(const page of \[\.\.\.this\.bitmaps\.keys\(\)\]\) if \(!keep\.has\(page\)\) this\.bitmaps\.delete\(page\);/);
  });
});

/** A clock that only moves when the pace sleeps. */
const clock = () => {
  const state = { now: 0, slept: [] as number[], hidden: false };
  const pace = new ComicReadingPace(() => state.now, async ms => { state.slept.push(ms); state.now += ms; }, () => state.hidden);
  return { state, pace };
};

describe("The background preparation never competes with a page turn", () => {
  it("waits while a leaf moves and for a moment after it lands; the page being read then goes at once", async () => {
    const { state, pace } = clock();
    pace.turnChanged(true);
    let done = false;
    const waiting = pace.ready(4, [3, 4, 5], "page").then(() => { done = true; });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    assert.equal(done, false);
    pace.turnChanged(false);
    const landed = state.now;
    await waiting;
    assert.ok(state.now - landed >= ComicReadingPace.quietAfterTurnMs, "quiet after the turn");
    assert.ok(state.now - landed < ComicReadingPace.quietAfterTurnMs + ComicReadingPace.aheadCooldownMs, "no cooldown for the page being read");
  });

  it("pages beyond the reading window wait a cooldown, much longer when the device struggles", async () => {
    const normal = clock(); normal.state.now = 10_000;
    await normal.pace.ready(40, [3, 4, 5], "page");
    assert.deepEqual(normal.state.slept, [ComicReadingPace.aheadCooldownMs]);
    const hot = clock(); hot.state.now = 10_000;
    hot.pace.turnChanged(true);
    for (let frame = 0; frame < 30; frame++) { hot.state.now += 33; hot.pace.frame(); }
    hot.pace.turnChanged(false); hot.state.now += 5_000;
    assert.equal(hot.pace.strained, true);
    await hot.pace.ready(40, [3, 4, 5], "page");
    assert.deepEqual(hot.state.slept, [ComicReadingPace.strainedCooldownMs]);
    // The heavy half of a page already started waits only for the quiet, never a cooldown.
    const regions = clock(); regions.state.now = 10_000;
    await regions.pace.ready(40, [3, 4, 5], "regions");
    assert.deepEqual(regions.state.slept, []);
  });

  it("notices a struggling device from the turns' own frames, and its recovery, without flickering", () => {
    const { state, pace } = clock();
    const frames = (count: number, interval: number) => { for (let i = 0; i < count; i++) { state.now += interval; pace.frame(); } };
    pace.turnChanged(true); frames(60, 16.7); assert.equal(pace.strained, false, "60 fps");
    frames(60, 30); assert.equal(pace.strained, true, "33 fps");
    frames(60, 21); assert.equal(pace.strained, true, "between the two thresholds it stays");
    frames(60, 8.3); assert.equal(pace.strained, false, "120 fps");
    // A pause while a page is still being prepared is not a slow frame.
    const other = clock(); other.pace.turnChanged(true);
    for (let i = 0; i < 30; i++) { other.state.now += i % 2 ? 16 : 400; other.pace.frame(); }
    assert.equal(other.pace.strained, false);
  });

  it("nothing runs while the app is hidden, and leaving the comic cancels the wait", async () => {
    const { state, pace } = clock(); state.now = 10_000; state.hidden = true;
    let done = false; const waiting = pace.ready(3, [3], "page").then(() => { done = true; });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    assert.equal(done, false); state.hidden = false; await waiting;
    const controller = new AbortController(), busy = clock(); busy.pace.turnChanged(true);
    const cancelled = busy.pace.ready(3, [3], "page", controller.signal);
    controller.abort();
    await assert.rejects(cancelled, (error: Error) => error.name === "AbortError");
  });

  it("the converter waits before each page and before its recognition, then picks the page the reader wants now", async () => {
    const calls: string[] = []; let wanted = [0];
    const asset = async (index: number) => { calls.push(`page ${index}`); return { path: `pages/${String(index + 1).padStart(3, "0")}.png`, data: new Uint8Array([1]), width: 10, height: 10, mimeType: "image/png" as const }; };
    await new ComicConverter().convert({ id: "paced", title: "HQ", totalPages: 4, pageProvider: asset, priority: () => wanted,
      regionProvider: async index => { calls.push(`regions ${index}`); return []; } }, {
      pace: async (index, stage) => { calls.push(`wait ${stage} ${index}`); if (calls.length === 1) wanted = [2]; },
    });
    // It asked to wait for page 0, the reader turned to page 2 meanwhile: page 2 goes first.
    assert.deepEqual(calls.slice(0, 6), ["wait page 0", "page 2", "wait regions 2", "regions 2", "wait page 0", "page 0"]);
    assert.equal(calls.filter(call => call.startsWith("regions")).length, 4);
    const view = read("src/views/ComicReaderView.ts");
    assert.match(view, /pace: \(pageIndex, stage\) => this\.pace\.ready\(pageIndex, \[this\.currentPage - 1, this\.currentPage, this\.currentPage \+ 1\], stage, conversion\.signal\)/);
    assert.match(view, /this\.pace\.turnChanged\(active\);/);
    assert.match(view, /this\.pace\.frame\(\);\s*this\.renderer\?\.drawTurn\(this\.geometry, plan, fold, this\.bitmapSource, this\.theme, this\.pace\.strained\)/);
    assert.match(view, /await this\.pace\.ready\(page - 1, \[pageNumber - 1\], "page", controller\.signal\)/, "the older OCR overlay too");
    assert.match(read("src/reader/comic/interaction/ComicConversionService.ts"), /onPageProcessed: options\.onPageReady, pace: options\.pace \}/);
    assert.match(read("src/reader/comic/interaction/ComicPreparationQueue.ts"), /pace: \(pageIndex, stage\) => this\.pace\.ready\(pageIndex, \[\], stage, controller\.signal\)/, "the library's own preparation cools down between pages");
  });

  it("only a struggling device trades the moving leaf's resampler for the plain one; the page at rest keeps the best", () => {
    const renderer = read("src/reader/comic/ComicTurnRenderer.ts");
    assert.match(renderer, /drawTurn\([^)]*strained = false\): void \{\s*const context = this\.begin\(geometry, theme, strained\);/);
    assert.match(renderer, /imageSmoothingQuality = strained \? "low" : "high"/);
    assert.match(renderer, /drawRest\(geometry: ComicGeometry, pages: ComicRestPages, bitmaps: ComicBitmaps, theme: ComicTheme\): void \{\s*const context = this\.begin\(geometry, theme\);/);
  });
});
