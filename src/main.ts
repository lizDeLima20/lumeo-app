import "./styles/reset.css";
import "./styles/variables.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/components.css";
import "./styles/onboarding.css";
import "./styles/library.css";
import "./styles/book-physical.css";
import "./styles/auth.css";
import "./styles/home.css";
import "@fontsource-variable/literata";
// The Estúdio's fonts (SIL OFL): only their @font-face rules load here; each file is fetched the first
// time a text uses it (and kept offline by the service worker). Latin subset: Portuguese and Spanish.
import "@fontsource/comic-neue/latin-400.css";
import "@fontsource/comic-neue/latin-700.css";
import "@fontsource/comic-neue/latin-400-italic.css";
import "@fontsource/comic-neue/latin-700-italic.css";
import "@fontsource/bangers/latin-400.css";
import "@fontsource/courier-prime/latin-400.css";
import "@fontsource/courier-prime/latin-700.css";
import "@fontsource/courier-prime/latin-400-italic.css";
import "@fontsource/courier-prime/latin-700-italic.css";
import "./styles/reader.css";
import "./styles/reading-review.css";
import "./styles/comic.css";
import "./styles/collections.css";
import "./styles/catalog.css";
import "./styles/drive-comic-covers.css";
import "./styles/privacy.css";
import "./styles/native-launch-splash.css";
import "./styles/premium-badge.css";
import "./styles/studio.css";
import "./styles/community.css";
import "./styles/web-desktop.css";
import { Capacitor } from "@capacitor/core";
import { App } from "./core/App";
import { EnvironmentConfig } from "./config/EnvironmentConfig";
import { GlobalErrorHandler } from "./errors/GlobalErrorHandler";
import { I18nManager } from "./i18n/I18nManager";
import { AndroidRuntimeDiagnostics } from "./platform/AndroidRuntimeDiagnostics";
import { NativeLaunchSplash } from "./platform/NativeLaunchSplash";
import { ServiceWorkerRegistrationService } from "./pwa/ServiceWorkerRegistrationService";

// A WebView too old for the app: public/compat/webview-check.js is already showing how to update it.
if ((window as Window & { lumeoWebViewUnsupported?: string[] }).lumeoWebViewUnsupported) throw new Error("LUMEO_WEBVIEW_UNSUPPORTED");

// "web" or "android": the Lumeo Web's own layout for wide screens (web-desktop.css) applies only in the browser,
// so the Android app (tablets included) keeps exactly its layout.
document.documentElement.dataset.platform = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web";

const outlet = document.querySelector<HTMLElement>("#app");
const header = document.querySelector<HTMLElement>("#app-header");
const footer = document.querySelector<HTMLElement>("#app-footer");

if (!outlet || !header || !footer) throw new Error(I18nManager.shared.t("error.app.missingContainers"));

const errors = new GlobalErrorHandler(outlet);
errors.bind();
const app = new App(outlet, header, footer);
const nativeSplash = new NativeLaunchSplash();
void (async () => {
  await I18nManager.shared.initialize();
  nativeSplash.show();
  AndroidRuntimeDiagnostics.start(new EnvironmentConfig().read());
  // The sign-in screen, when there is one, shows only after the launch splash has left.
  await app.start(() => nativeSplash.hide());
  await nativeSplash.hide();
})().catch(async error => {
  await nativeSplash.hide();
  errors.showStartupFailure(error);
});
new ServiceWorkerRegistrationService().register(import.meta.env.PROD);
