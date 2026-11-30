/*
 * Runs before the app, in plain ES5 so that even a very old WebView executes it. Lumeo needs a
 * Chromium 80 or newer WebView: the app is built for ES2020 (optional chaining, ??), and the newer
 * APIs it uses are polyfilled in vite.config.ts. An older one cannot even parse the app and showed
 * a blank screen; this explains, in the person's language,
 * how to update "Android System WebView" (or Chrome, its provider on Android 7 to 9) from the Play
 * Store - and says plainly when a device without the Play Store cannot. Nothing stored is touched.
 */
(function (global) {
  "use strict";
  var MINIMUM = 80;
  var PLAY = "https://play.google.com/store/apps/details?id=com.google.android.webview";
  var TEXT = {
    "pt-BR": {
      title: "Atualize o Android System WebView",
      body: "O Lumeo precisa de uma versão mais nova do Android System WebView, o componente do Android que mostra o aplicativo. Atualize-o pela Play Store e abra o Lumeo de novo. Seus livros e seu progresso continuam guardados.",
      chrome: "No Android 7, 8 e 9, atualize também o Google Chrome: nessas versões é ele que mostra o aplicativo.",
      button: "Abrir na Play Store",
      noStore: "Sem a Play Store, este aparelho não consegue atualizar esse componente, e o Lumeo não pode abrir nele.",
      version: "Versão encontrada: {found}. Necessária: {minimum} ou mais nova."
    },
    "pt-PT": {
      title: "Atualize o Android System WebView",
      body: "O Lumeo precisa de uma versão mais recente do Android System WebView, o componente do Android que mostra a aplicação. Atualize-o na Play Store e abra o Lumeo outra vez. Os seus livros e o seu progresso continuam guardados.",
      chrome: "No Android 7, 8 e 9, atualize também o Google Chrome: nessas versões é ele que mostra a aplicação.",
      button: "Abrir na Play Store",
      noStore: "Sem a Play Store, este dispositivo não consegue atualizar esse componente e o Lumeo não pode abrir nele.",
      version: "Versão encontrada: {found}. Necessária: {minimum} ou mais recente."
    },
    "en-US": {
      title: "Update Android System WebView",
      body: "Lumeo needs a newer version of Android System WebView, the part of Android that displays the app. Update it from the Play Store and open Lumeo again. Your books and progress stay saved.",
      chrome: "On Android 7, 8 and 9, also update Google Chrome: on those versions it is what displays the app.",
      button: "Open in Play Store",
      noStore: "Without the Play Store, this device cannot update that component, and Lumeo cannot open on it.",
      version: "Version found: {found}. Required: {minimum} or newer."
    },
    es: {
      title: "Actualiza Android System WebView",
      body: "Lumeo necesita una versión más reciente de Android System WebView, el componente de Android que muestra la app. Actualízalo desde Play Store y vuelve a abrir Lumeo. Tus libros y tu progreso siguen guardados.",
      chrome: "En Android 7, 8 y 9, actualiza también Google Chrome: en esas versiones es el que muestra la app.",
      button: "Abrir en Play Store",
      noStore: "Sin Play Store, este dispositivo no puede actualizar ese componente y Lumeo no puede abrirse en él.",
      version: "Versión encontrada: {found}. Necesaria: {minimum} o más reciente."
    }
  };

  function chromeMajor(agent) { var match = /Chrome\/(\d+)/.exec(agent || ""); return match ? parseInt(match[1], 10) : 0; }
  function androidMajor(agent) { var match = /Android (\d+)/.exec(agent || ""); return match ? parseInt(match[1], 10) : 0; }

  /** What this WebView lacks of what the app uses; empty when it can run the app. */
  function missing(win) {
    var gaps = [], agent = win.navigator && win.navigator.userAgent, major = chromeMajor(agent);
    if (major && major < MINIMUM) gaps.push("chromium");
    try { if (!win.crypto || typeof win.crypto.getRandomValues !== "function") gaps.push("crypto"); } catch (error) { gaps.push("crypto"); }
    // A content policy may forbid eval: only a syntax error means the syntax is missing.
    try { new Function("var a = null; return a?.b ?? 1;"); } catch (error) { if (error && error.name === "SyntaxError") gaps.push("syntax"); }
    return gaps;
  }

  /** The system language: the one chosen in Lumeo lives in IndexedDB, out of reach of a script this early. */
  function locale(win) {
    // The same rule as I18nManager.detect: only Portugal is pt-PT, anything unsupported is English.
    var parts = String((win.navigator && (win.navigator.language || win.navigator.userLanguage)) || "").replace(/_/g, "-").toLowerCase().split("-");
    if (parts[0] === "pt") return parts.indexOf("pt", 1) > 0 ? "pt-PT" : "pt-BR";
    if (parts[0] === "es") return "es";
    return "en-US";
  }

  function element(doc, tag, style, text) {
    var node = doc.createElement(tag);
    if (style) node.setAttribute("style", style);
    if (text) node.appendChild(doc.createTextNode(text));
    return node;
  }

  function show(win) {
    var doc = win.document, words = TEXT[locale(win)], agent = win.navigator && win.navigator.userAgent;
    var found = chromeMajor(agent) ? "Chromium " + chromeMajor(agent) : "?";
    var screen = element(doc, "section", "position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;overflow:auto;box-sizing:border-box;padding:1.5rem 1rem;background:#0c0b12;color:#f5f3ff;font-family:sans-serif;line-height:1.5");
    screen.setAttribute("role", "alertdialog"); screen.setAttribute("aria-labelledby", "lumeo-webview-title");
    var card = element(doc, "div", "box-sizing:border-box;width:100%;max-width:30rem;margin:8vh auto 0;padding:1.5rem;border:1px solid #5946b2;border-radius:1rem;background:#17151f");
    var title = element(doc, "h1", "margin:0 0 .75rem;font-size:1.4rem;line-height:1.25", words.title); title.id = "lumeo-webview-title";
    card.appendChild(title);
    card.appendChild(element(doc, "p", "margin:0 0 .75rem;font-size:1rem", words.body));
    var android = androidMajor(agent);
    if (android >= 7 && android <= 9) card.appendChild(element(doc, "p", "margin:0 0 .75rem;font-size:1rem", words.chrome));
    var link = element(doc, "a", "display:block;box-sizing:border-box;min-height:3rem;margin:1.25rem 0;padding:.8rem 1rem;border-radius:.75rem;background:#5946b2;color:#fff;font-weight:700;font-size:1rem;text-align:center;text-decoration:none", words.button);
    link.setAttribute("href", PLAY);
    card.appendChild(link);
    card.appendChild(element(doc, "p", "margin:0 0 .5rem;color:#c9c3e6;font-size:.9rem", words.noStore));
    card.appendChild(element(doc, "p", "margin:0;color:#9d97b8;font-size:.8rem", words.version.replace("{found}", found).replace("{minimum}", "Chromium " + MINIMUM)));
    screen.appendChild(card);
    doc.body.appendChild(screen);
  }

  var api = { MINIMUM: MINIMUM, missing: missing, locale: locale, show: show, chromeMajor: chromeMajor };
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  var gaps = missing(global);
  if (!gaps.length) return;
  // main.ts stops when it sees this, so a WebView that can parse the app but lacks part of it does not run it halfway.
  global.lumeoWebViewUnsupported = gaps;
  if (global.document.body) show(global);
  else global.document.addEventListener("DOMContentLoaded", function () { show(global); });
})(this);
