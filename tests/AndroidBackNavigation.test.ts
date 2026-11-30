import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* Android's Back closed the app from any screen (reader included): without @capacitor/app,
 * Capacitor leaves Back to the system. The full-screen player and Drive details even put
 * themselves in the history so that Back would close them. */
it("Android's Back goes back in the app's history first, and leaves only when there is nothing behind", () => {
  const activity = readFileSync("android/app/src/main/java/com/lumeo/reader/MainActivity.java", "utf8");
  const handler = activity.slice(activity.indexOf("getOnBackPressedDispatcher().addCallback"), activity.indexOf("// Notification channels"));
  assert.match(handler, /webView\.canGoBack\(\)\) \{ webView\.goBack\(\); return; \}/);
  assert.match(handler, /setEnabled\(false\);\s*getOnBackPressedDispatcher\(\)\.onBackPressed\(\);\s*setEnabled\(true\);/, "leaving the app works as before, and Back works again when the app comes back");
  assert.ok(activity.indexOf("super.onCreate(savedInstanceState);") < activity.indexOf("getOnBackPressedDispatcher().addCallback"), "registered once the bridge (and its WebView) exists");
  for (const view of ["src/views/AudiobooksView.ts", "src/views/DriveItemDetails.ts"]) assert.match(readFileSync(view, "utf8"), /history\.pushState/, `${view} relies on Back going through the history`);
});
