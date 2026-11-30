import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* AdMob reads https://lumeo-livros.vercel.app/app-ads.txt. Without the file, vercel.json's SPA
 * catch-all answered it with index.html (the sign-in screen), and AdMob could not verify the app. */
it("app-ads.txt is a static file with the AdMob seller line", () => {
  assert.equal(readFileSync("public/app-ads.txt", "utf8"), "google.com, pub-4093252669064077, DIRECT, f08c47fec0942fa0\n");
  // Vercel serves an existing file before rewrites; nothing may rewrite or redirect this path.
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));
  for (const rule of [...(vercel.rewrites ?? []), ...(vercel.redirects ?? [])]) assert.notEqual(rule.source, "/app-ads.txt");
});
