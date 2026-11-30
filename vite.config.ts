import { defineConfig } from "vite";

/**
 * Lumeo's Android bundle is a personal, offline-first library.  It speaks to
 * Google Drive directly after native consent and deliberately has no /api
 * proxy: a WebView must never turn a relative request into an accidental
 * dependency on a local or Vercel BFF.
 */
export default defineConfig({
  // Android System WebView on supported devices does not consistently parse
  // newer assignment operators such as `??=`. Keep the offline bundle at a
  // conservative syntax level; this affects transpilation only, not reader
  // or balloon-recognition behaviour.
  build: {
    target: "es2020",
    rollupOptions: {
      output: {
        // PDF.js currently references the ECMAScript Iterator global. Android
        // WebView 83 (present on the G7max test device) predates it. Define
        // only the standard iterator prototype when the platform has none.
        // Array.prototype.at and crypto.randomUUID arrived in Chromium 92; the
        // app uses both, so older WebViews get them here too.
        intro: `if (typeof globalThis.Iterator === "undefined") {
  const lumeoIteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
  globalThis.Iterator = function Iterator() {};
  globalThis.Iterator.prototype = lumeoIteratorPrototype;
}
if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, "at", { configurable: true, writable: true, value: function at(index) {
    const length = this.length >>> 0, position = Math.trunc(Number(index)) || 0, target = position < 0 ? length + position : position;
    return target < 0 || target >= length ? undefined : this[target];
  } });
}
if (typeof crypto !== "undefined" && typeof crypto.randomUUID !== "function" && typeof crypto.getRandomValues === "function") {
  crypto.randomUUID = function randomUUID() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  };
}
if (typeof ReadableStream !== "undefined" && !ReadableStream.prototype[Symbol.asyncIterator]) {
  // PDF.js reads text with "for await" over a ReadableStream (Chromium 124): without it every
  // PDF failed in getTextContent ("is not async iterable") and read as "invalid or corrupt".
  ReadableStream.prototype.values = function values({ preventCancel = false } = {}) {
    const reader = this.getReader();
    return {
      next: () => reader.read(),
      return: async value => { if (!preventCancel) await reader.cancel(value); reader.releaseLock(); return { done: true, value }; },
      [Symbol.asyncIterator]() { return this; },
    };
  };
  ReadableStream.prototype[Symbol.asyncIterator] = ReadableStream.prototype.values;
}
if (typeof Element !== "undefined" && !Element.prototype.replaceChildren) {
  const lumeoReplaceChildren = function (...children) {
    while (this.firstChild) this.removeChild(this.firstChild);
    for (const child of children) this.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  };
  Element.prototype.replaceChildren = lumeoReplaceChildren;
  if (typeof DocumentFragment !== "undefined") DocumentFragment.prototype.replaceChildren = lumeoReplaceChildren;
  if (typeof Document !== "undefined") Document.prototype.replaceChildren = lumeoReplaceChildren;
}`,
      },
    },
  },
  resolve: {
    // PDF.js's modern build needs a very recent Chromium: "Iterator is not defined" in its worker on
    // Android 9's WebView 113 left every PDF import stuck at 10%. The legacy build polyfills its main
    // thread, but its worker - a context of its own, also outside the intro above - still called
    // Promise.withResolvers (Chromium 119). The app's worker (src/pdf/pdf.worker.ts) defines what is
    // missing and then loads PDF.js's legacy worker; every "?url" import of the worker gets it.
    alias: [
      { find: /^pdfjs-dist$/, replacement: "pdfjs-dist/legacy/build/pdf.mjs" },
      { find: /^pdfjs-dist\/build\/pdf\.worker\.min\.mjs\?url$/, replacement: "/src/pdf/pdf.worker.ts?worker&url" },
    ],
  },
  // PDF.js starts its worker as a module (type: "module").
  worker: { format: "es" },
  server: {
    port: 5173,
    strictPort: true,
  },
});
