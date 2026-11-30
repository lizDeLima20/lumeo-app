import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { copyText } from "../src/services/CopyText";

/* Android's WebView may accept the Clipboard API, refuse it, or never answer it. */
function webView(clipboard: "copies" | "refuses" | "hangs" | "absent", command = true) {
  const log: string[] = [];
  const writeText = (text: string) => clipboard === "copies" ? (log.push(`api:${text}`), Promise.resolve())
    : clipboard === "refuses" ? Promise.reject(new DOMException("denied", "NotAllowedError")) : new Promise<void>(() => undefined);
  const area = { value: "", style: { cssText: "" }, setAttribute: () => undefined, select: () => undefined, setSelectionRange: () => undefined, remove: () => log.push("removed") };
  const document = { createElement: () => area, body: { append: () => log.push("appended") }, execCommand: (name: string) => { log.push(`command:${name}:${area.value}`); return command; } };
  const previous = { navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"), document: Object.getOwnPropertyDescriptor(globalThis, "document") };
  Object.defineProperty(globalThis, "navigator", { value: { clipboard: clipboard === "absent" ? undefined : { writeText } }, configurable: true });
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  const restore = () => { for (const [key, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as Record<string, unknown>)[key]; } };
  return { log, restore };
}

describe("copying text on Android's WebView", () => {
  for (const [clipboard, expected] of [["copies", ["api:trecho"]], ["refuses", ["appended", "command:copy:trecho", "removed"]], ["hangs", ["appended", "command:copy:trecho", "removed"]], ["absent", ["appended", "command:copy:trecho", "removed"]]] as const) {
    it(`Clipboard API ${clipboard}: the text is copied`, async () => {
      const page = webView(clipboard);
      try { assert.equal(await copyText("trecho", 20), true); assert.deepEqual(page.log, expected); } finally { page.restore(); }
    });
  }

  it("says so when nothing could copy it", async () => {
    const page = webView("refuses", false);
    try { assert.equal(await copyText("trecho", 20), false); assert.ok(page.log.includes("removed"), "the hidden field never stays behind"); } finally { page.restore(); }
  });

  it("the reader and the diagnostic both use it and tell the person the result", () => {
    const reader = readFileSync("src/views/ReaderView.ts", "utf8");
    assert.match(reader, /const copied=await copyText\(this\.selectedAnchor\.selectedText\);this\.selections\.clear\(\);this\.showHint\(copied\?"reader\.copied":"reader\.copyFailed"\);/);
    assert.doesNotMatch(reader, /navigator\.clipboard/);
    assert.match(readFileSync("src/views/SettingsView.ts", "utf8"), /return copyText\(diagnostic\);/);
  });
});
