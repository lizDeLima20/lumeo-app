import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";

/* Opening Lumeo on Android went dark splash → white → dark app: the WebView's default white and the
   light default theme showed until the app's JavaScript made its presentation, fading in from transparent. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = read("public/compat/launch-splash.js");
type Node = { tag: string; className: string; attrs: Record<string, string>; children: Node[]; text?: string; src?: string; alt?: string; parentNode?: Node | null };
type Api = { TEXT: Record<string, string>; LOCALE_KEY: string; locale(win: unknown): string; applies(win: unknown): boolean; mount(win: unknown): Node | null };
const api = (): Api => { const box = { module: { exports: {} as Api } }; runInNewContext(code, box); return box.module.exports; };
const element = (tag: string): Node => {
  const node: Node = { tag, className: "", attrs: {}, children: [] };
  return Object.assign(node, {
    setAttribute: (name: string, value: string) => { node.attrs[name] = value; },
    getAttribute: (name: string) => name in node.attrs ? node.attrs[name] : null,
    appendChild: (child: Node) => { child.parentNode = node; node.children.push(child); },
    insertBefore: (child: Node) => { child.parentNode = node; node.children.unshift(child); },
    removeChild: (child: Node) => { node.children = node.children.filter(item => item !== child); child.parentNode = null; },
  });
};
const page = (extra: object = {}) => {
  const body = element("body"), html = element("html"), timers: Array<() => void> = [];
  const win = { document: { body, documentElement: html, createElement: element, createTextNode: (text: string) => ({ tag: "#text", text }) },
    navigator: { language: "pt-BR" }, localStorage: { getItem: () => null }, setTimeout: (run: () => void) => { timers.push(run); }, androidBridge: {}, ...extra };
  return { win, body, html, timers };
};

describe("Launch presentation without the white flash", () => {
  it("is in the page before anything is painted: first thing in <body>, after the WebView check", () => {
    const html = read("index.html");
    assert.match(html, /<body>\s*<script src="\/compat\/launch-splash\.js"><\/script>/);
    assert.ok(html.indexOf("webview-check.js") < html.indexOf("launch-splash.js") && html.indexOf("launch-splash.js") < html.indexOf('type="module"'));
    // Dark even before the app's stylesheet arrives.
    assert.match(html, /<style>\.native-launch-splash\[data-static\] \{[^}]*position: fixed;[^}]*inset: 0;[^}]*background: #0c0b12;/);
    assert.doesNotMatch(code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").replace(/"[^"\n]*"/g, '""'), /=>|\blet\b|\bconst\b|`|\bclass\b/, "plain ES5, like webview-check.js");
  });

  it("the WebView itself starts dark, not white, and the native splash has the same dark", () => {
    assert.match(read("capacitor.config.ts"), /android: \{[\s\S]*backgroundColor: "#0c0b12"/);
    const styles = read("android/app/src/main/res/values/styles.xml");
    assert.match(styles, /windowSplashScreenBackground">#0C0B12/); assert.match(styles, /android:windowBackground">#0C0B12/);
  });

  it("shows only in Lumeo's Android app, already visible, with the logo and the words in the reader's language", () => {
    const { win, body, html } = page();
    const splash = api().mount(win)!;
    assert.equal(body.children[0], splash);
    assert.match(splash.className, /native-launch-splash native-launch-splash--visible/, "no fade in from transparent");
    assert.equal(splash.attrs["data-static"], "");
    assert.equal(splash.children[0].src, "/icons/lumeo-logo.png");
    assert.equal(splash.children[1].children[0].text, "Tenha uma boa leitura");
    assert.match(html.className, /lumeo-launching/);
    assert.equal(api().mount(page({ androidBridge: undefined }).win), null, "the web/PWA is unchanged");
    assert.equal(api().mount(page({ lumeoWebViewUnsupported: ["chromium"] }).win), null, "never covers the WebView update instructions");
  });

  it("uses the language chosen in Lumeo (mirrored by I18nManager), else the system's", () => {
    const stored = (value: string | null) => ({ localStorage: { getItem: (key: string) => key === "lumeo.launchLocale" ? value : null } });
    assert.equal(api().locale(page(stored("es")).win), "es");
    assert.equal(api().locale(page(stored("pt-PT")).win), "pt-PT");
    assert.equal(api().locale(page({ ...stored("xx"), navigator: { language: "en-GB" } }).win), "en-US");
    assert.equal(api().locale(page({ localStorage: { getItem: () => { throw new Error("blocked"); } }, navigator: { language: "pt-PT" } }).win), "pt-PT");
    assert.match(read("src/i18n/I18nManager.ts"), /localStorage\.setItem\("lumeo\.launchLocale", this\.current\)/);
    assert.equal(api().LOCALE_KEY, "lumeo.launchLocale");
  });

  it("says exactly what the app's own presentation says, in the four languages", () => {
    assert.deepEqual({ ...api().TEXT }, { "pt-BR": PT_BR["ui.splash.goodReading"], "pt-PT": PT_PT["ui.splash.goodReading"], "en-US": EN_US["ui.splash.goodReading"], es: ES["ui.splash.goodReading"] });
  });

  it("the app takes the same element over and removes it; it leaves by itself only if the app never starts", () => {
    const source = read("src/platform/NativeLaunchSplash.ts");
    assert.match(source, /querySelector<HTMLElement>\("\.native-launch-splash\[data-static\]"\)/);
    assert.match(source, /existing\.dataset\.adopted = ""/);
    assert.match(source, /classList\.remove\("lumeo-launching"\)/);
    assert.match(source, /this\.element \?\? \(typeof document === "undefined" \? null : document\.querySelector<HTMLElement>\("\.native-launch-splash\[data-static\]"\)\)/, "a start that failed early still shows its error");
    const { win, timers } = page(); const splash = api().mount(win)!;
    splash.attrs["data-adopted"] = ""; timers.forEach(run => run());
    assert.ok(splash.parentNode, "adopted: the app decides when it leaves");
    const abandoned = page(); const lost = api().mount(abandoned.win)!; abandoned.timers.forEach(run => run());
    assert.equal(lost.parentNode, null);
  });
});
