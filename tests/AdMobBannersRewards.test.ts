import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { NO_HOLD, RewardGate, type RewardServer } from "../src/monetization/RewardGate";

/* Banners and rewarded videos are separate switches in ~/.lumeo/admob.properties: enabled=true is the
 * banners alone, and only rewards=true adds the videos and the free plan's video rules. */
const gradle = readFileSync("android/app/build.gradle", "utf8");

it("enabled=true turns on the banners only; the video rules need rewards=true as well", () => {
  assert.match(gradle, /def admobRealReady = admobAppId && admobBannerId && admob\.getProperty\('enabled'\)\?\.trim\(\) == 'true'/);
  assert.match(gradle, /def admobRewardsReady = admobRealReady && admobRewardedId && admob\.getProperty\('rewards'\)\?\.trim\(\) == 'true'/);
  assert.match(gradle, /resValue 'bool', 'lumeo_ads_enabled', admobRealReady \? 'true' : 'false'/);
  assert.match(gradle, /resValue 'string', 'lumeo_admob_banner_id', admobRealReady \? admobBannerId : ''/);
  // No rewarded unit, no rewarded request: a banner build can never ask a download for a video.
  // Real videos only with rewards=true; a test APK with the diagnostic previews them with Google's test unit.
  assert.match(gradle, /resValue 'string', 'lumeo_admob_rewarded_id', admobRewardsReady \? admobRewardedId : \(rewardPreview && admobRealReady \? admobTestRewardedId : ''\)/);
  assert.match(gradle, /resValue 'bool', 'lumeo_rewards_required', admobRewardsReady \|\| \(rewardPreview && admobRealReady\) \? 'true' : 'false'/);
  assert.match(gradle, /def rewardPreview = project\.findProperty\('lumeoRewardDiagnostic'\) == 'true'/);
  assert.doesNotMatch(gradle, /'lumeo_rewards_required', admobRealReady/);
  // Without real ads the ads SDK, its automatic start and the advertising ID stay out of the release.
  assert.match(gradle, /if \(!admobRealReady\) sourceSets\.release\.manifest\.srcFile 'src\/releaseNoAds\/AndroidManifest\.xml'/);
});

it("a release with ads refuses malformed ids, ids of two AdMob accounts and Google's test ids", () => {
  for (const guard of [/appId must look like/, /ad unit ids must look like/, /must belong to the same AdMob account/, /Google's test ids never go into a release/, /rewards=true needs rewardedId/]) assert.match(gradle, guard);
  // The test ids stay in debug builds only.
  assert.match(gradle, /debug \{[\s\S]*resValue 'string', 'lumeo_admob_banner_id', admobTestBannerId[\s\S]*release \{/);
});

it("without the video rules downloads, imports and Drive links are never held", async () => {
  let called = false;
  const server = new Proxy({}, { get: () => () => { called = true; return Promise.reject(new Error("must not be called")); } }) as RewardServer;
  const gate = new RewardGate(false, { premium: false, refresh: async () => ({}) as never }, server, { ensureReady: async () => true, show: async () => ({ earned: true }) }, null);
  for (const kind of ["download", "link"] as const) assert.equal(await gate.hold(kind), NO_HOLD);
  assert.equal(called, false, "the reward server is not even asked");
  // The app turns the rules on only when the native side says this build requires them.
  const app = readFileSync("src/core/App.ts", "utf8");
  assert.match(app, /if \(this\.premium\.premium \|\| !this\.ads\.requiresRewards\) return;/);
  assert.match(readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoAdsPlugin.java", "utf8"), /value\.put\("rewardsRequired", configured && enabled\(\) && rewardsRequired\(\)\);/);
});

it("Premium sells only what the build has: no 'no videos' nor 'no limits' when the free plan has neither; no ads at all, said plainly", () => {
  const view = readFileSync("src/views/PremiumView.ts", "utf8");
  assert.match(view, /this\.t\("premium\.freePoint2"\), \.\.\.\(this\.videos\(\) \? \[this\.t\("premium\.freePoint3"\)\] : \[\]\)/);
  assert.match(view, /if \(this\.videos\(\)\) benefits\.append\(this\.points\(\[this\.t\("premium\.annualPoint1"\), this\.t\("premium\.annualPoint2"\), this\.t\("premium\.annualPoint3"\), this\.t\("premium\.annualPoint4"\)\]\)\);/);
  assert.match(view, /benefits\.append\(this\.createElement\("p", "premium-plan__text premium-plan__banners", this\.t\("premium\.bannersNote"\)\)\);/);
  // Premium has no ads (decision of 2026-11-26), said the same way in every language: the banners are the free plan's.
  const texts = readFileSync("src/i18n/locales/screens.ts", "utf8") + readFileSync("src/i18n/locales/pt-PT.ts", "utf8");
  for (const note of ["Os banners discretos aparecem apenas no plano gratuito. No Premium não há anúncios.", "As faixas discretas aparecem apenas no plano gratuito. No Premium não há anúncios.", "Discreet banners appear only on the free plan. Premium has no ads.", "Los banners discretos aparecen solo en el plan gratuito. En Premium no hay anuncios."]) assert.ok(texts.includes(`"premium.bannersNote": "${note}"`), note);
  assert.doesNotMatch(texts, /"premium\.bannersNote": "[^"]*(no Premium e no plano|on Premium and|en Premium y en)/i, "never 'Premium keeps the banners'");
  // The AdsController enforces it: no banner, no reader band, no consent form for Premium.
  const controller = readFileSync("src/monetization/AdsController.ts", "utf8");
  assert.match(controller, /private adsAllowed\(\): boolean \{ return this\.ready && !this\.premium\.premium; \}/);
  assert.match(controller, /if \(!this\.adsAllowed\(\) \|\| this\.route === null \|\| this\.overlayOpen\(\)\) return false;/);
  assert.match(readFileSync("src/core/App.ts", "utf8"), /new PremiumView\(this\.premium, \(\) => this\.router\.navigate\("library"\), \(\) => this\.ads\.requiresRewards,/);
});
