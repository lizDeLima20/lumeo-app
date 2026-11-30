// Comic reader performance in real Chrome: the old way against the new, on the same machine.
// Run: npm run test:comic-performance. Results land on window.comicPerf.
import { comicImageDimensions } from "../../src/reader/comic/ComicImageDimensions";
import { ComicLayout } from "../../src/reader/comic/ComicLayout";
import { ComicFoldGeometry } from "../../src/reader/comic/ComicFoldGeometry";
import { ComicReadingPace } from "../../src/reader/comic/ComicReadingPace";
import { ComicSpreadMap } from "../../src/reader/comic/ComicSpreadMap";
import { ComicTurnRenderer } from "../../src/reader/comic/ComicTurnRenderer";
import { ComicPagePrefetchPlanner } from "../../src/reader/comic/ComicPagePrefetchPlanner";
import { comicModelImage, COMIC_MODEL_SIDE } from "../../src/reader/comic/interaction/MobileSamComicSegmentation";

const STAGE = { width: 412, height: 860 }, DPR = 2.625; // a common mid-range phone
const frameOf = () => new Promise<number>(resolve => requestAnimationFrame(resolve));

/** A scanned-looking page: noise, panels, balloons - enough detail that resampling costs what it does on a real page. */
async function page(type: string, width = 2400, height = 3600): Promise<Blob> {
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d")!;
  const noise = context.createImageData(width, 400);
  for (let i = 0; i < noise.data.length; i += 4) { const v = Math.random() * 255; noise.data[i] = v; noise.data[i + 1] = 255 - v; noise.data[i + 2] = v / 2; noise.data[i + 3] = 255; }
  for (let y = 0; y < height; y += 400) context.putImageData(noise, 0, y);
  context.lineWidth = 14; context.strokeStyle = "#000";
  for (let i = 0; i < 6; i++) { context.strokeRect(60, 60 + i * 580, width - 120, 520); context.fillStyle = "#fff"; context.beginPath(); context.ellipse(500 + i * 200, 220 + i * 580, 300, 120, 0, 0, Math.PI * 2); context.fill(); context.stroke(); }
  return new Promise(resolve => canvas.toBlob(blob => resolve(blob!), type, .9));
}

function target(size: { width: number; height: number }) {
  const scale = Math.min(STAGE.width / size.width, STAGE.height / size.height);
  return { width: Math.floor(size.width * scale * DPR), height: Math.floor(size.height * scale * DPR) };
}

/** Main-thread milliseconds one page costs to put on its canvas, old way and new way. */
async function renderCost(blob: Blob) {
  const runs = { old: [] as number[], new: [] as number[] };
  for (let run = 0; run < 6; run++) {
    { // Before: decode whole, then resample on the main thread onto a willReadFrequently canvas.
      const image = await createImageBitmap(blob); const size = target(image);
      const canvas = document.createElement("canvas"); canvas.width = size.width; canvas.height = size.height;
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
      const started = performance.now();
      context.fillStyle = "#fff"; context.fillRect(0, 0, size.width, size.height);
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, size.width, size.height); context.getImageData(0, 0, 1, 1);
      runs.old.push(performance.now() - started); image.close();
    }
    { // Now: the browser decodes already resampled (off the main thread); the canvas copy is 1:1.
      const size = target(comicImageDimensions(new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer()))!);
      const image = await createImageBitmap(blob, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" });
      const canvas = document.createElement("canvas"); canvas.width = size.width; canvas.height = size.height;
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
      const started = performance.now();
      context.fillStyle = "#fff"; context.fillRect(0, 0, size.width, size.height);
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, size.width, size.height); context.getImageData(0, 0, 1, 1);
      runs.new.push(performance.now() - started); image.close();
    }
  }
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  return { oldMs: median(runs.old), newMs: median(runs.new) };
}

/** Header size against the decoder's own, and how long each takes to learn a page's shape. */
async function sizes(blobs: Record<string, Blob>) {
  const result: Record<string, { header: unknown; decoded: unknown; headerMs: number; decodeMs: number }> = {};
  for (const [type, blob] of Object.entries(blobs)) {
    let started = performance.now();
    const header = comicImageDimensions(new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer()));
    const headerMs = performance.now() - started;
    started = performance.now(); const image = await createImageBitmap(blob); const decodeMs = performance.now() - started;
    result[type] = { header, decoded: { width: image.width, height: image.height }, headerMs, decodeMs }; image.close();
  }
  return result;
}

/** Pages turned while the balloons' preparation runs (busy main-thread slices standing for its
 *  container detection and cutouts), unpaced as before and paced as now. */
async function turnsUnderPreparation(bitmaps: HTMLCanvasElement[], mode: "none" | "unpaced" | "paced") {
  const paced = mode === "paced";
  const canvas = document.createElement("canvas"); document.body.append(canvas);
  const renderer = new ComicTurnRenderer(canvas); renderer.resize(STAGE.width, STAGE.height, DPR);
  const geometry = ComicLayout.geometry("single", STAGE.width, STAGE.height, 2 / 3);
  const map = new ComicSpreadMap(40, "single"), pace = new ComicReadingPace();
  const source = { get: (n: number) => bitmaps[n % bitmaps.length] };
  let stop = false, slices = 0;
  const preparation = (async () => {
    for (let pageIndex = 10; !stop && mode !== "none"; pageIndex++) {
      if (paced) await pace.ready(pageIndex, [], "page").catch(() => undefined);
      for (let slice = 0; slice < 4 && !stop; slice++) {
        if (paced && slice === 2) await pace.ready(pageIndex, [], "regions");
        const until = performance.now() + 90; while (performance.now() < until) { /* busy: one stage of a page */ } slices++;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
  })();
  const intervals: number[] = [];
  for (let turn = 0; turn < 6; turn++) {
    const plan = map.plan(map.positionOfPage(turn + 1), 1)!;
    const fold = new ComicFoldGeometry(ComicLayout.slot(geometry, "right")), grab = fold.grabAt(geometry.top + geometry.pageHeight * .86);
    pace.turnChanged(true);
    let last = await frameOf(); const started = last;
    while (last - started < 820) {
      const now = await frameOf(); intervals.push(now - last); last = now;
      const t = Math.min(1, (now - started) / 820);
      renderer.drawTurn(geometry, plan, fold.fold(grab, (1 - Math.cos(Math.PI * t)) / 2, 0), source, "dark", pace.strained); pace.frame();
    }
    pace.turnChanged(false);
    renderer.drawRest(geometry, map.rest(plan.target), source, "dark");
    await new Promise(resolve => setTimeout(resolve, 2000)); // reading the page (a real reader spends far longer)
  }
  stop = true; await preparation; canvas.remove();
  const sorted = [...intervals].sort((a, b) => a - b);
  return { frames: intervals.length, longFrames: intervals.filter(value => value > 50).length, p95Ms: sorted[Math.floor(sorted.length * .95)]!, worstMs: sorted[sorted.length - 1]!, preparationSlices: slices };
}

/** Page bitmap memory after reading 60 pages: every page kept (before) against the kept window (now). */
function memoryAfterLongRead() {
  const bytesPerPage = target({ width: 2400, height: 3600 }).width * target({ width: 2400, height: 3600 }).height * 4;
  const map = new ComicSpreadMap(200, "single"), planner = new ComicPagePrefetchPlanner();
  const before = new Set<number>(), now = new Map<number, true>();
  for (let page = 1; page <= 60; page++) {
    const position = map.positionOfPage(page), needed = map.neededPages(position);
    needed.forEach(n => before.add(n));
    const keep = planner.retained(page, 200, needed);
    for (const key of [...now.keys()]) if (!keep.has(key)) now.delete(key);
    needed.forEach(n => now.set(n, true));
  }
  return { beforeMB: before.size * bytesPerPage / 1048576, nowMB: now.size * bytesPerPage / 1048576, beforePages: before.size, nowPages: now.size };
}

/** The page sent to the native models: sizes, bytes, and the geometry the native side will derive from it. */
async function modelImages() {
  const out: Array<Record<string, unknown>> = [];
  for (const [type, width, height] of [["image/jpeg", 2400, 3600], ["image/webp", 1988, 3056], ["image/png", 1600, 2400], ["image/jpeg", 3600, 2400], ["image/jpeg", 800, 1000]] as const) {
    const blob = await page(type, width, height), data = new Uint8Array(await blob.arrayBuffer());
    const started = performance.now();
    const sent = await comicModelImage({ data, mimeType: type as never });
    const ms = performance.now() - started;
    const decoded = await createImageBitmap(new Blob([new Uint8Array(sent.data)], { type: sent.mimeType }));
    // ComicModelGeometry.of(): model input = longest side MODEL_SIDE, from whatever image arrives.
    const model = (w: number, h: number) => { const r = COMIC_MODEL_SIDE / Math.max(w, h); return [Math.round(w * r), Math.round(h * r)]; };
    out.push({ type, width, height, resized: sent.resized, mime: sent.mimeType, sentWidth: decoded.width, sentHeight: decoded.height,
      originalBytes: data.length, sentBytes: sent.data.length, ms, modelFromOriginal: model(width, height), modelFromSent: model(decoded.width, decoded.height) });
    decoded.close();
  }
  return out;
}

(async () => {
  const models = await modelImages();
  const blobs = { jpeg: await page("image/jpeg"), webp: await page("image/webp"), png: await page("image/png", 1600, 2400) };
  const render = await renderCost(blobs.jpeg);
  const sized = await sizes(blobs);
  const bitmaps = await Promise.all([1, 2, 3].map(async () => {
    const blob = await page("image/jpeg"), size = target({ width: 2400, height: 3600 });
    const image = await createImageBitmap(blob, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" });
    const canvas = document.createElement("canvas"); canvas.width = size.width; canvas.height = size.height;
    canvas.getContext("2d", { alpha: false, willReadFrequently: true })!.drawImage(image, 0, 0); image.close(); return canvas;
  }));
  const baseline = await turnsUnderPreparation(bitmaps, "none");
  const unpaced = await turnsUnderPreparation(bitmaps, "unpaced");
  const paced = await turnsUnderPreparation(bitmaps, "paced");
  (window as unknown as { comicPerf: unknown }).comicPerf = { render, sized, baseline, unpaced, paced, memory: memoryAfterLongRead(), models };
})().catch(error => { (window as unknown as { comicPerf: unknown }).comicPerf = { error: String(error?.stack ?? error) }; });
