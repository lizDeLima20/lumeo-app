// The screen an Android WebView too old for Lumeo shows instead of a blank page:
// public/compat/webview-check.js, as it renders on Android 9 with WebView 66. ?lang=es
const params = new URLSearchParams(location.search);
const code = await (await fetch("/compat/webview-check.js")).text();
const box: { exports: Record<string, unknown> } = { exports: {} };
new Function("module", code)(box);
(box.exports as { show(win: unknown): void }).show({ document, navigator: { language: params.get("lang") ?? "pt-BR", userAgent: "Mozilla/5.0 (Linux; Android 9; wv) AppleWebKit/537.36 Chrome/66.0.3359.158 Mobile Safari/537.36" } });
(window as unknown as { layoutReady: boolean }).layoutReady = true;
