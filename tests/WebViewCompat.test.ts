import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

/* An Android WebView too old for the app (Android 9 ships Chromium 66) showed a blank screen. */
const code = readFileSync("public/compat/webview-check.js", "utf8");
type Check = { MINIMUM: number; missing(win: unknown): string[]; locale(win: unknown): string };
const check = (): Check => {
  const box = { module: { exports: {} as Check } }; runInNewContext(code, box);
  // Arrays made inside the sandbox have its own prototype: copied out before comparing.
  const api = box.module.exports;
  return { ...api, missing: (win: unknown) => Array.from(api.missing(win)) };
};
const agent = (chrome: number, android = 9) => `Mozilla/5.0 (Linux; Android ${android}; wv) AppleWebKit/537.36 Chrome/${chrome}.0.0.0 Mobile Safari/537.36`;

describe("WebView compatibility check", () => {
  it("is plain ES5, so even a very old WebView runs it", () => {
    assert.doesNotMatch(code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").replace(/"[^"\n]*"/g, '""'), /=>|\blet\b|\bconst\b|`|\bclass\b/);
    assert.match(readFileSync("index.html", "utf8"), /<script src="\/compat\/webview-check\.js"><\/script>[\s\S]*<script type="module"/, "classic script, before the app");
  });

  it("refuses Android 9's own WebView and anything below Chromium 80 (the ES2020 build)", () => {
    assert.deepEqual(check().missing({ navigator: { userAgent: agent(66) }, crypto: {} }), ["chromium", "crypto"]);
    assert.ok(check().missing({ navigator: { userAgent: agent(79) }, crypto: globalThis.crypto }).includes("chromium"));
  });

  it("keeps WebView 80 to 91 (such as the G7max test device's 83): what they lack is polyfilled", () => {
    assert.deepEqual(check().missing({ navigator: { userAgent: agent(83, 10) }, crypto: { getRandomValues: () => undefined } }), []);
    const config = readFileSync("vite.config.ts", "utf8");
    for (const polyfill of ["Array.prototype.at", "crypto.randomUUID", "globalThis.Iterator"]) assert.ok(config.includes(polyfill), polyfill);
  });

  it("PDF.js comes from its legacy build, and its worker from the app's polyfilled one", () => {
    const config = readFileSync("vite.config.ts", "utf8");
    assert.match(config, /find: \/\^pdfjs-dist\$\/, replacement: "pdfjs-dist\/legacy\/build\/pdf\.mjs"/);
    assert.match(config, /replacement: "\/src\/pdf\/pdf\.worker\.ts\?worker&url"/);
    const worker = readFileSync("src/pdf/pdf.worker.ts", "utf8");
    assert.ok(worker.indexOf("./pdfWorkerPolyfills") < worker.indexOf("pdfjs-dist/legacy/build/pdf.worker.min.mjs"), "polyfills before PDF.js");
  });

  it("accepts an updated WebView on every supported Android", () => {
    for (const android of [7, 9, 14, 16]) assert.deepEqual(check().missing({ navigator: { userAgent: agent(120, android) }, crypto: globalThis.crypto }), []);
  });

  it("speaks the person's language, with the app's own fallback (English)", () => {
    const locale = (language: string) => check().locale({ navigator: { language } });
    assert.deepEqual(["pt-BR", "pt", "pt_PT", "pt-PT", "es-AR", "en-GB", "de"].map(locale), ["pt-BR", "pt-BR", "pt-PT", "pt-PT", "es", "en-US", "en-US"]);
  });

  it("stops the app instead of running it halfway", () => {
    assert.match(readFileSync("src/main.ts", "utf8"), /if \(\(window as Window & \{ lumeoWebViewUnsupported\?: string\[\] \}\)\.lumeoWebViewUnsupported\) throw new Error\("LUMEO_WEBVIEW_UNSUPPORTED"\);/);
  });
});
