import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* The rewarded video, tested on a phone apart from the app: Google's test unit only, no reward
 * server, nothing granted, and only in a test APK built with -PlumeoRewardDiagnostic=true. */
const activity = readFileSync("android/app/src/rewardDiagnostic/java/com/lumeo/reader/RewardedDiagnosticActivity.java", "utf8");
const gradle = readFileSync("android/app/build.gradle", "utf8");

it("o diagnóstico usa só as unidades de teste do Google e nunca fala com o servidor de recompensas", () => {
  const units = [...activity.matchAll(/ca-app-pub-(\d{16})\/\d{10}/g)].map(match => match[1]);
  assert.ok(units.length >= 2);
  assert.ok(units.every(publisher => publisher === "3940256099942544"), "only Google's test account");
  for (const forbidden of [/FirebaseFunctions/, /serverCall/, /confirmReward|startReward|commitUsage|reserveUsage/, /R\.string\.lumeo_admob/]) assert.doesNotMatch(activity, forbidden);
  // Every step the SDK reports is logged, and the result says nothing was granted.
  for (const step of [/"load requested"/, /"loaded adapter="/, /"opened \(full screen\)"/, /"impression \(playing\)"/, /"reward callback type="/, /"closed"/, /"load failed code="/, /granted=false/]) assert.match(activity, step);
});

it("só entra num APK de teste pedido de propósito; nunca num AAB nem no app normal", () => {
  assert.match(gradle, /def rewardPreview = project\.findProperty\('lumeoRewardDiagnostic'\) == 'true'/);
  assert.match(gradle, /\n    if \(rewardPreview\) \{\n        if \(bundling\) throw/);
  // A bundle never carries it: refused with the other test-only items before anything is built.
  assert.match(gradle, /def bundling = gradle\.startParameter\.taskNames\.any \{ it\.toLowerCase\(\)\.contains\('bundle'\) \}/);
  assert.match(gradle, /if \(rewardPreview\) refused << 'lumeoRewardDiagnostic \(rewarded preview and diagnostic screen\)'/);
  assert.match(gradle, /if \(bundling\) throw new GradleException\('lumeoRewardDiagnostic is for test APKs only, never a bundle'\)/);
  assert.doesNotMatch(readFileSync("android/app/src/main/AndroidManifest.xml", "utf8"), /RewardedDiagnosticActivity/);
  // The app's own flow is untouched: the free plan's video rule still comes only from rewards=true.
  // A store build (no diagnostic): the rule is still only rewards=true; the preview never reaches a bundle.
  assert.match(gradle, /resValue 'bool', 'lumeo_rewards_required', admobRewardsReady \|\| \(rewardPreview && admobRealReady\) \? 'true' : 'false'/);
});

it("um APK de teste com aparelhos de teste não pede anúncio nenhum num aparelho que não seja de teste", () => {
  const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoAdsPlugin.java", "utf8");
  assert.match(plugin, /private boolean realAdsBlocked\(\) \{\s+if \(getContext\(\)\.getString\(R\.string\.lumeo_admob_test_devices\)\.trim\(\)\.isEmpty\(\)\) return false;\s+if \(isTestDevice\(\)\) return false;/);
  assert.match(plugin, /!started\.get\(\) \|\| realAdsBlocked\(\)\) \{ call\.resolve\(new JSObject\(\)\.put\("height", 0\)\); return; \}/);
  assert.match(plugin, /!started\.get\(\) \|\| realAdsBlocked\(\)\) \{\s*(?:Log\.w\([^;]+;\s*)?call\.reject\("[^"]+", "REWARDED_UNAVAILABLE"\); return;\s*\}/);
});

it("o diagnóstico nunca volta por cima do app: tarefa própria, fora dos recentes, e fecha sozinho", () => {
  const manifest = readFileSync("android/app/src/rewardDiagnostic/AndroidManifest.xml", "utf8");
  assert.match(manifest, /android:taskAffinity="com\.lumeo\.reader\.rewarddiagnostic"/);
  assert.match(manifest, /android:excludeFromRecents="true"/);
  assert.match(activity, /output\.postDelayed\(this::finish, 4000\)/);
  // Nothing in the app starts it: only adb, in a test APK.
  for (const file of ["android/app/src/main/java/com/lumeo/reader/MainActivity.java", "android/app/src/main/java/com/lumeo/reader/LumeoAdsPlugin.java"]) assert.doesNotMatch(readFileSync(file, "utf8"), /RewardedDiagnosticActivity/);
});

it("o app fala com o servidor do Lumeo (Supabase /rewards), não com funções do Firebase", () => {
  const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/LumeoAdsPlugin.java", "utf8");
  assert.doesNotMatch(plugin, /FirebaseFunctions/);
  for (const [name, path] of [["getAdStatus", "status"], ["startReward", "start"], ["confirmReward", "confirm"], ["reserveUsage", "reserve"], ["commitUsage", "commit"], ["releaseUsage", "release"]])
    assert.match(plugin, new RegExp(`SERVER_ROUTES\\.put\\("${name}", "/rewards/${path}"\\)`));
  assert.match(plugin, /LumeoServer\.call\(getContext\(\), path, data, false,/);
  // The preview (rules on the phone) only where the build says so: a test APK with the diagnostic.
  assert.match(plugin, /value\.put\("rewardsPreview", configured && enabled\(\) && rewardsRequired\(\) && rewardsPreview\(\)\);/);
  assert.match(gradle, /resValue 'bool', 'lumeo_rewards_preview', !admobRewardsReady && rewardPreview && admobRealReady \? 'true' : 'false'/);
  assert.match(readFileSync("src/core/App.ts", "utf8"), /const preview = this\.ads\.previewsRewards \? new PreviewRewardServer\(\) : null;/);
});
