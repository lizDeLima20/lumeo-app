import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { AdsController } from "../src/monetization/AdsController";
import { ReaderAdSlot, setReaderAdHost } from "../src/monetization/ReaderAdSlot";

Object.assign(globalThis, { document: { querySelector: () => null } });
const page = { style: { setProperty: () => undefined } } as unknown as HTMLElement;
const plan = (status: "unknown" | "free" | "premium") => ({ current: { status }, premium: status === "premium", subscribe: () => () => undefined });
function ads(prepared: { enabled: boolean; privacyOptionsRequired: boolean }) {
  const calls: string[] = [];
  return { calls, plugin: { prepare: async () => { calls.push("prepare"); return { ...prepared, canRequestAds: true, rewardsRequired: false, bannerHeight: 50 }; },
    privacyOptions: async () => { calls.push("privacy"); return {}; }, showBanner: async () => ({ height: 0 }), hideBanner: async () => undefined, destroyBanner: async () => undefined, showRewarded: async () => ({ earned: false }) } };
}

it("'Privacy and ads' applies with ads, to the free plan, where Google's consent requires it; Premium sees no ads, so it has nothing to review", async () => {
  const cases: Array<[string, "free" | "premium" | "unknown", { enabled: boolean; privacyOptionsRequired: boolean }, boolean]> = [
    ["required", "free", { enabled: true, privacyOptionsRequired: true }, true],
    ["not required (Brazil, most countries)", "free", { enabled: true, privacyOptionsRequired: false }, false],
    ["build without ads", "free", { enabled: false, privacyOptionsRequired: true }, false],
    ["Premium (no ads at all, since 2026-11-26)", "premium", { enabled: true, privacyOptionsRequired: true }, false],
    ["plan not known yet", "unknown", { enabled: true, privacyOptionsRequired: true }, true],
  ];
  for (const [label, status, prepared, expected] of cases) {
    const fake = ads(prepared), controller = new AdsController(plan(status) as never, fake.plugin as never, page);
    assert.equal(await controller.privacyOptionsAvailable(), expected, label);
    if (expected) { await controller.openPrivacyOptions(); assert.ok(fake.calls.includes("privacy"), label); }
    else await assert.rejects(controller.openPrivacyOptions(), { code: "PRIVACY_OPTIONS_NOT_REQUIRED" }, label);
    if (!expected) assert.ok(!fake.calls.includes("privacy"), label);
  }
  // Without the ads plugin (web, tests) there is nothing to open.
  assert.equal(await new AdsController(plan("free") as never, null, page).privacyOptionsAvailable(), false);
});

it("Premium shows the button hidden and inert until the consent says it applies; the native side refuses otherwise", () => {
  const view = readFileSync("src/views/PremiumView.ts", "utf8");
  assert.match(view, /privacy\.hidden = true; privacy\.disabled = true;/);
  assert.match(view, /const showPrivacy = \(shown: boolean\): void => \{ privacy\.hidden = !shown; privacy\.disabled = !shown \|\| privacyOpening; \};/);
  assert.doesNotMatch(view, /privacy\.hidden = !LumeoAds\.available/);
  assert.match(readFileSync("src/core/App.ts", "utf8"), /\{ available: \(\) => this\.ads\.privacyOptionsAvailable\(\), open: \(\) => this\.ads\.openPrivacyOptions\(\) \}/);
  assert.match(readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoAdsPlugin.java", "utf8"),
    /public void privacyOptions\(PluginCall call\) \{\s+if \(!enabled\(\) \|\| consent == null \|\| consent\.getPrivacyOptionsRequirementStatus\(\) != ConsentInformation\.PrivacyOptionsRequirementStatus\.REQUIRED\) \{\s+call\.reject\("[^"]+", "PRIVACY_OPTIONS_NOT_REQUIRED"\); return;/);
});

it("comic reader: the settings panel takes the banner down while open, as in the book reader", () => {
  assert.match(readFileSync("src/views/ComicReaderView.ts", "utf8"), /\(\) => \{ this\.manager\.settings\.syncPreferences\(\); this\.drawRest\(\); \}, open => this\.adSlot\.controlsChanged\(open\),/);
  // What that wiring does: a banner on screen goes away when the panel opens and none appears while it is open.
  const host = { shown: 0, hidden: 0, height: () => 50, inset: () => 0, show() { this.shown++; }, hide() { this.hidden++; } };
  setReaderAdHost(host);
  const frames: Array<() => void> = [], slot = new ReaderAdSlot(5, () => undefined, run => { frames.push(run); return frames.length; }, () => undefined);
  const turn = (pageNumber: number) => { slot.pageShown(pageNumber, () => 300); frames.splice(0).forEach(run => run()); };
  for (let pageNumber = 1; pageNumber <= 6; pageNumber++) turn(pageNumber);
  assert.equal(host.shown, 1);
  slot.controlsChanged(true); assert.equal(host.hidden, 1, "opening the panel hides the banner");
  for (let pageNumber = 7; pageNumber <= 20; pageNumber++) turn(pageNumber);
  assert.equal(host.shown, 1, "never shown while the panel is open");
  setReaderAdHost(null);
});
