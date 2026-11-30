/*
 * Android only: Lumeo's dark launch presentation, in the page from its very first frame.
 * Android's system splash leaves as soon as the WebView draws. Before, the presentation was made
 * by the app's JavaScript once the language had loaded, fading in from transparent - so for a
 * moment the WebView's white and the light default theme showed between the two dark screens.
 * This runs at the top of <body>, before anything is painted, in plain ES5 like webview-check.js.
 * NativeLaunchSplash (src/platform) takes this same element over and removes it when the app is ready.
 */
(function (global) {
  "use strict";
  // The same words as "ui.splash.goodReading" in each locale (tests/LaunchSplash.test.ts compares them).
  var TEXT = { "pt-BR": "Tenha uma boa leitura", "pt-PT": "Tenha uma boa leitura", "en-US": "Have a great reading session", es: "Que tengas una buena lectura" };
  /** The language chosen in Lumeo lives in IndexedDB, out of reach this early: I18nManager mirrors it here. */
  var LOCALE_KEY = "lumeo.launchLocale";
  /** Only when the app never takes the presentation over (it could not start) does it leave by itself. */
  var ABANDONED_MS = 20000;

  function locale(win) {
    try { var saved = win.localStorage && win.localStorage.getItem(LOCALE_KEY); if (saved && TEXT.hasOwnProperty(saved)) return saved; } catch (error) { /* storage blocked: the system language */ }
    // The same rule as I18nManager.detect: only Portugal is pt-PT, anything unsupported is English.
    var parts = String((win.navigator && win.navigator.language) || "").replace(/_/g, "-").toLowerCase().split("-");
    if (parts[0] === "pt") return parts.indexOf("pt", 1) > 0 ? "pt-PT" : "pt-BR";
    if (parts[0] === "es") return "es";
    return "en-US";
  }

  /** Lumeo's Android app (Capacitor's bridge is in every page it loads), able to run the app. */
  function applies(win) { return !!win.androidBridge && !win.lumeoWebViewUnsupported; }

  function mount(win) {
    var doc = win.document;
    if (!applies(win) || !doc.body) return null;
    var words = TEXT[locale(win)];
    var splash = doc.createElement("section");
    splash.className = "native-launch-splash native-launch-splash--visible";
    splash.setAttribute("data-static", "");
    splash.setAttribute("aria-label", words);
    var logo = doc.createElement("img");
    logo.className = "native-launch-splash__logo";
    logo.src = "/icons/lumeo-logo.png";
    logo.alt = "Lumeo";
    var copy = doc.createElement("p");
    copy.className = "native-launch-splash__copy";
    copy.appendChild(doc.createTextNode(words));
    splash.appendChild(logo);
    splash.appendChild(copy);
    doc.body.insertBefore(splash, doc.body.firstChild);
    doc.documentElement.className += " lumeo-launching";
    win.setTimeout(function () {
      if (splash.getAttribute("data-adopted") === null && splash.parentNode) splash.parentNode.removeChild(splash);
    }, ABANDONED_MS);
    return splash;
  }

  var api = { TEXT: TEXT, LOCALE_KEY: LOCALE_KEY, locale: locale, applies: applies, mount: mount };
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  mount(global);
})(this);
