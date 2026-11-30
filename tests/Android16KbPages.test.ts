import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* Google Play refused the 1.3 (9) bundle: ONNX Runtime 1.20.0 shipped a 4 KB-aligned
 * libonnxruntime4j_jni.so. 1.22.0 is 16 KB aligned but declares Android 7, and Lumeo keeps Android 6. */
it("ONNX Runtime is 16 KB ready, and Android 6 keeps installing without ever loading it", () => {
  const gradle = readFileSync("android/app/build.gradle", "utf8"), manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
  const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/ComicSegmentationPlugin.java", "utf8");
  const version = /onnxruntime-android:(\d+)\.(\d+)\.(\d+)"/.exec(gradle);
  assert.ok(version && (Number(version[1]) > 1 || Number(version[2]) >= 22), `ONNX Runtime ${version?.slice(1).join(".")} has a 4 KB JNI library`);
  assert.match(readFileSync("android/variables.gradle", "utf8"), /minSdkVersion = 23/, "Android 6 is still supported");
  assert.match(manifest, /<uses-sdk tools:overrideLibrary="ai\.onnxruntime" \/>/);
  assert.match(plugin, /static boolean runtimeSupported\(int sdk\) \{ return sdk >= 24; \}/);
  for (const method of ["segment", "segmentBalloons"]) {
    const body = plugin.slice(plugin.indexOf(`public void ${method}(PluginCall call) {`));
    assert.match(body, /^public void \w+\(PluginCall call\) \{\s+if \(unsupported\(call\)\) return;/, `${method} checks Android 7 before touching ONNX Runtime`);
  }
  // The refusal on Android 6 is caught: the comic opens with no tappable balloons, never an error screen.
  assert.match(readFileSync("src/reader/comic/interaction/ComicPageRegionReader.ts", "utf8"), /\} catch \(error\) \{[\s\S]{0,400}COMIC_ML_PAGE_FAILED[\s\S]{0,300}return \{ regions: \[\] \};/);
});
