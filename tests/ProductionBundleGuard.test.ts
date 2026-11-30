import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* What goes to Google Play is an AAB, and an AAB is production only. Verified for real with Gradle's
 * --dry-run (configuration only, nothing built): each item below makes `bundleRelease` fail. */
const gradle = readFileSync("android/app/build.gradle", "utf8"), noAds = readFileSync("android/app/src/releaseNoAds/AndroidManifest.xml", "utf8");

it("um AAB recusa aparelhos de teste, IDs de teste do Google, pré-visualização, diagnóstico, debugRewards e debug", () => {
  const guard = gradle.slice(gradle.indexOf("if (bundling) {"), gradle.indexOf("if (refused) throw"));
  for (const item of ["if (admobTestDevices) refused << 'testDeviceIds", "if (rewardPreview) refused << 'lumeoRewardDiagnostic", "it.contains('3940256099942544')", "admob.getProperty('debugRewards')?.trim() == 'true'", "contains('bundledebug')"])
    assert.ok(guard.includes(item), item);
  assert.match(gradle, /if \(refused\) throw new GradleException\("A bundle for Google Play cannot carry: /);
  // The guard runs while the build is configured: before any task, for any bundle task.
  assert.ok(gradle.indexOf("if (bundling) {") < gradle.indexOf("buildTypes {"));
});

it("o APK de teste continua podendo levar aparelhos de teste e o diagnóstico", () => {
  assert.match(gradle, /defaultConfig\.resValue 'string', 'lumeo_admob_test_devices', admobTestDevices\.join\(','\)/);
  assert.match(gradle, /sourceSets\.release\.java\.srcDirs \+= 'src\/rewardDiagnostic\/java'/);
});

it("release sem anúncios não leva nem o id de app de teste do Google", () => {
  assert.match(noAds, /<meta-data android:name="com\.google\.android\.gms\.ads\.APPLICATION_ID" tools:node="remove" \/>/);
  assert.match(noAds, /MobileAdsInitProvider[^>]*tools:node="remove"/);
});

it("nenhuma dependência do Firebase Cloud Functions: o servidor é o Supabase", () => {
  assert.doesNotMatch(gradle, /firebase-functions"/);
  assert.doesNotMatch(readFileSync("functions/src/index.ts", "utf8"), /getAdStatus|admobRewardCallback|from "\.\/monetization"/);
});
