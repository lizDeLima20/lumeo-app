import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { AdsController } from "../src/monetization/AdsController";
import { ReaderAdSlot, setReaderAdHost } from "../src/monetization/ReaderAdSlot";
import { PaginationEngine } from "../src/reader/reflow/PaginationEngine";

/* After the tests on the phone: a comic's banner went away as soon as a balloon was touched, and a
 * book's banner never appeared, because its text runs down to ~22px from the bottom of the page. */

function world(every: number, height = 50) {
  const events: string[] = [], frames: Array<() => void> = [];
  setReaderAdHost({ height: () => height, inset: () => 0, show: () => events.push("show"), hide: () => events.push("hide") });
  const slot = new ReaderAdSlot(every, () => undefined, run => { frames.push(run); return frames.length; }, id => { if (id > 0 && id <= frames.length) frames[id - 1] = () => undefined; });
  const flush = (): void => { frames.splice(0).forEach(run => run()); };
  const page = (number: number, free = 300): void => { slot.pageShown(number, () => free); flush(); };
  return { slot, events, flush, page };
}

it("HQ: opening, closing and touching balloons neither hides the banner nor restarts the count", () => {
  const view = readFileSync("src/views/ComicReaderView.ts", "utf8");
  // The touch that opens a balloon used to clear the banner.
  assert.doesNotMatch(view, /addEventListener\("pointerdown", this\.clearAd/);
  assert.doesNotMatch(view, /adSlot\.clear\(\)/);
  const { slot, events, flush, page } = world(5);
  for (let number = 1; number <= 6; number++) page(number);
  assert.deepEqual(events, ["show"]);
  // A balloon opens and closes, a still tap lands on the page, the same page is drawn again (rotation, balloon re-anchored).
  slot.pageShown(6, () => 300); flush();
  assert.deepEqual(events, ["show"], "nothing a balloon does reaches the slot as a page change");
  assert.equal(slot.covered, 50);
  // Only a real page change takes it away, and the next one comes 5 pages later.
  page(7); assert.deepEqual(events, ["show", "hide"]);
  for (let number = 8; number <= 10; number++) page(number);
  assert.deepEqual(events, ["show", "hide"], "4 turns since the banner: not yet");
  page(11); assert.deepEqual(events, ["show", "hide", "show"], "5 pages later");
  setReaderAdHost(null);
});

it("HQ: a page that starts to move takes the banner away; a turn given up brings it back on the same page", () => {
  const view = readFileSync("src/views/ComicReaderView.ts", "utf8");
  assert.match(view, /this\.adSlot\.turnChanged\(active\);/);
  const { slot, events, flush, page } = world(5);
  for (let number = 1; number <= 6; number++) page(number);
  slot.turnChanged(true); assert.deepEqual(events, ["show", "hide"]);
  slot.turnChanged(false); flush();
  assert.deepEqual(events, ["show", "hide", "show"], "same page: the banner it earned comes back");
  // A turn that completes: the controller ends the drag, then the new page arrives in the same task.
  slot.turnChanged(true); slot.turnChanged(false); slot.pageShown(7, () => 300); flush();
  assert.deepEqual(events, ["show", "hide", "show", "hide"], "no flash of the old banner over the new page");
  setReaderAdHost(null);
});

it("panels and controls only borrow the banner's place: it returns when they close, on the same page", () => {
  const { slot, events, flush, page } = world(10);
  for (let number = 1; number <= 11; number++) page(number);
  slot.controlsChanged(true); slot.controlsChanged(false); flush();
  assert.deepEqual(events, ["show", "hide", "show"]);
  // A touch on a book's page (it turns it or opens the controls) gives the place up for that page.
  slot.clear(); slot.controlsChanged(true); slot.controlsChanged(false); flush();
  assert.deepEqual(events, ["show", "hide", "show", "hide"]);
  setReaderAdHost(null);
});

it("HQ: an enlarged balloon is laid out above a banner on screen", () => {
  assert.match(readFileSync("src/views/ComicReaderView.ts", "utf8"), /reservedBottom: \(\) => this\.adSlot\.covered,/);
  assert.match(readFileSync("src/reader/comic/interaction/ComicBubbleView.ts", "utf8"), /height: Math\.max\(1, layerHeight - reserved\)/);
});

const root = (): { values: Map<string, string>; element: HTMLElement } => {
  const values = new Map<string, string>();
  return { values, element: { style: { setProperty: (name: string, value: string) => values.set(name, value) } } as unknown as HTMLElement };
};
const plan = (status: "free" | "premium") => ({ current: { status }, premium: status === "premium", subscribe: () => () => undefined });
const plugin = (enabled: boolean) => ({ prepare: async () => ({ enabled, canRequestAds: true, privacyOptionsRequired: false, rewardsRequired: false, bannerHeight: 56 }),
  showBanner: async () => ({ height: 0 }), hideBanner: async () => undefined, destroyBanner: async () => undefined, showRewarded: async () => ({ earned: false }), privacyOptions: async () => ({}) });

it("a faixa do banner existe só no plano gratuito numa build com anúncios; com Premium ou sem anúncios, as páginas ficam como eram", async () => {
  Object.assign(globalThis, { document: { querySelector: () => null } });
  // Premium has no ads at all (decision of 2026-11-26): no band, no banner, the pages as they always were.
  for (const [status, band] of [["free", "56px"], ["premium", "0px"]] as const) {
    const page = root();
    await new AdsController(plan(status) as never, plugin(true) as never, page.element).prepare();
    assert.equal(page.values.get("--lumeo-reader-ad-reserve") ?? "0px", band, status);
  }
  // Premium never gets the banner on any screen, nor the consent form or the ads SDK started for it.
  const premium = new AdsController(plan("premium") as never, plugin(true) as never, root().element);
  const calls: string[] = []; const spy = { ...plugin(true), prepare: async () => { calls.push("prepare"); return plugin(true).prepare(); }, showBanner: async () => { calls.push("show"); return { height: 56 }; } };
  const premiumSpy = new AdsController(plan("premium") as never, spy as never, root().element);
  await premiumSpy.start(); premiumSpy.routeChanged("library"); await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [], "Premium: no consent form, no banner");
  assert.equal(premium.shouldShow(), false);
  const other = root();
  const controller = new AdsController(plan("free") as never, plugin(false) as never, other.element);
  await controller.prepare(); await controller.start().catch(() => undefined);
  assert.equal(other.values.get("--lumeo-reader-ad-reserve") ?? "0px", "0px", "build without ads");
  // The band is the banner's own height, read by the slot (0 without ads: no band at all).
  const { slot } = world(20, 0);
  for (let number = 1; number <= 30; number++) slot.pageShown(number, () => 0);
  assert.equal(slot.dueAfter(1), false, "no banner to show, no band");
  setReaderAdHost(null);
});

it("livros: um banner a cada 5 páginas lidas; HQs a cada 3 (próxima versão)", () => {
  assert.match(readFileSync("src/monetization/MonetizationConfig.ts", "utf8"), /readerAdEvery: \{ book: 5, comic: 3 \}/);
  assert.match(readFileSync("src/views/ReaderView.ts", "utf8"), /new ReaderAdSlot\(MONETIZATION\.readerAdEvery\.book,[^;]*\{forwardOnly:true\}\)/);
});

it("livros: só contam páginas que avançam; voltar, tocar ou redesenhar a mesma página não conta", () => {
  const { slot, events, flush } = world(20);
  const forwardOnly = new ReaderAdSlot(20, () => undefined, run => { run(); return 0; }, () => undefined, { forwardOnly: true });
  void slot; void flush; void events;
  const shown: string[] = [];
  setReaderAdHost({ height: () => 56, inset: () => 0, show: () => shown.push("show"), hide: () => shown.push("hide") });
  forwardOnly.pageShown(1, () => 300);
  for (let round = 0; round < 15; round++) { forwardOnly.pageShown(2, () => 300); forwardOnly.pageShown(1, () => 300); forwardOnly.pageShown(1, () => 300); }
  assert.equal(forwardOnly.dueAfter(18), false, "back and forth between two pages: one new page, not 15");
  assert.deepEqual(shown.filter(event => event === "show"), []);
  for (let number = 2; number <= 19; number++) forwardOnly.pageShown(number, () => 300);
  // New pages after page 1: 2 to 20 are 19 of them; the next one is the 20th.
  forwardOnly.pageShown(20, () => 300);
  assert.deepEqual(shown, [], "19 new pages: not yet");
  assert.equal(forwardOnly.dueAfter(1), true, "the next page is owed the banner");
  forwardOnly.pageShown(21, () => 300);
  assert.deepEqual(shown, ["show"]);
  assert.equal(forwardOnly.dueAfter(1), false, "the count starts over");
  // A spread brings two pages per turn: 10 spreads are 20 pages.
  const spread = new ReaderAdSlot(20, () => undefined, run => { run(); return 0; }, () => undefined, { forwardOnly: true });
  spread.pageShown(1, () => 300, 2);
  for (let number = 3; number <= 19; number += 2) spread.pageShown(number, () => 300, 2);
  assert.equal(spread.dueAfter(2), true, "9 spreads read: the 10th is owed it");
  setReaderAdHost(null);
});

it("paginação: só a página do banner fica mais curta; o resto passa para a seguinte, sem perder nem repetir texto", () => {
  const words = (n: number, seed: number) => Array.from({ length: n }, (_, i) => `palavra${seed}x${i}`).join(" ");
  const document = { paragraphs: Array.from({ length: 60 }, (_, i) => ({ id: `p-${i}`, text: words(40 + (i % 7) * 9, i), sourcePage: 1, kind: i % 15 === 0 ? "heading" as const : "paragraph" as const })) };
  const metrics = { width: 360, height: 760, fontSize: 18, lineHeight: 1.6, margin: 24 };
  const engine = new PaginationEngine(), plain = engine.paginate(document as never, metrics);
  const target = 6, start = plain[target]!.startOffset;
  const text = (pages: ReturnType<PaginationEngine["paginate"]>) => pages.flatMap(page => page.paragraphs.map(piece => piece.text)).join(" ").replace(/\s+/g, " ").trim();
  const length = (page: { startOffset: number; endOffset: number }) => page.endOffset - page.startOffset;
  for (const pages of [1, 2]) {
    const banded = engine.paginate(document as never, { ...metrics, reserves: [{ offset: start, height: 120, pages }] });
    // Only the total of parts of the source page (internal, never shown) can differ; the labels 1A, 1B... do not.
    const same = (pages: typeof plain) => pages.map(({ sourcePartCount: _, ...page }) => page);
    assert.deepEqual(same(banded.slice(0, target)), same(plain.slice(0, target)), "the pages before it do not change");
    assert.equal(banded[target]!.startOffset, start);
    for (let index = target; index < target + pages; index++) assert.ok(length(banded[index]!) < length(plain[index]!) || banded[index]!.startOffset !== plain[index]!.startOffset, `page ${index} keeps the band`);
    assert.ok(length(banded[target]!) < length(plain[target]!), "the banner's page holds less text");
    assert.equal(text(banded), text(plain), "every word exactly once, in order");
    // Offsets leave out the space at each split (as they always did), so compare the words themselves.
    assert.equal(text(banded).replace(/\s/g, "").length, text(plain).replace(/\s/g, "").length);
    assert.ok(banded.length - plain.length <= pages, "at most one more page per shortened page");
    // The pages after the band are full pages again: they hold as much as an ordinary page.
    const after = banded.slice(target + pages, -1).map(length), usual = plain.slice(target + 1, -1).map(length);
    assert.ok(Math.min(...after) >= Math.min(...usual) * .8, "later pages keep the full height");
  }
  // No band (Premium, ads off): the very same pages.
  assert.deepEqual(engine.paginate(document as never, { ...metrics, reserves: [] }), plain);
});

it("leitor de livros: guarda a faixa na próxima página devida, mede o texto da página dupla e reduz só a página digitalizada do banner", () => {
  const reader = readFileSync("src/views/ReaderView.ts", "utf8");
  assert.match(reader, /return \{\.\.\.\(measured\?\{\.\.\.base,\.\.\.measured\}:base\),reserves:this\.adBands\};/);
  assert.match(reader, /if\(this\.reserveAdBand\(\)\)\{this\.renderReflowPages\(\);/);
  assert.match(reader, /this\.adBands\.push\(\{offset:next\.startOffset,height,pages:step\}\);this\.reflow\.repaginate\(this\.paginationMetrics\(\)\);/);
  assert.match(reader, /const band=this\.adSlot\.dueAfter\(1\);this\.element\?\.classList\.toggle\("reader--ad-band",band\);/);
  // The banner's real height and a small gap (the Android bar is already in the page's padding): no percentage.
  assert.match(reader, /private adBandHeight\(_pageHeight:number\):number\{return Math\.round\(this\.adSlot\.bandHeight\+8\);\}/);
  assert.match(reader, /:scope>:is\(\.open-book-page--left,\.open-book-page--right\):not\(\.open-book-page--verso\)/);
  const css = readFileSync("src/styles/reader.css", "utf8");
  // No band on the other pages any more: the text pages are as they always were.
  assert.doesNotMatch(css, /\.reflow-sheet:not\(\.reflow-sheet--cover\)\{padding-bottom:[^}]*--lumeo-reader-ad-reserve/);
  assert.doesNotMatch(css, /desktop-page-height:min\(calc\(100dvh - 8\.5rem - var\(--lumeo-reader-ad-reserve/);
  assert.match(css, /\.reader\.reader--image-mode\.reader--ad-band \.reader-stage\{padding-bottom:calc\(\.75rem \+ var\(--lumeo-reader-ad-band,var\(--lumeo-reader-ad-reserve,0px\)\)\)\}/);
  // The reader's menu sheet on phones stops above the banner's strip.
  assert.match(css, /@media \(max-width:40rem\)\{\.reader-settings\{bottom:calc\(\.45rem \+ var\(--lumeo-menu-ad-height,0px\)\);max-height:calc\(min\(88dvh,44rem\) - var\(--lumeo-menu-ad-height,0px\)\)\}\}/);
  assert.match(readFileSync("src/styles/home.css", "utf8"), /\.reader--ad-visible \.open-book-page__number/);
});
