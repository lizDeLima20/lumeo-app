import type { CapacitorConfig } from "@capacitor/cli";

/** The Android shell consumes the same Vite build used by the PWA. */
const config: CapacitorConfig = {
  appId: "com.lumeo.reader",
  appName: "Lumeo",
  webDir: "dist",
  android: {
    allowMixedContent: false,
    // The WebView's own colour before the page paints: the launch's dark, never the default white
    // (the page paints its own background over it once loaded, in the light or the dark theme).
    backgroundColor: "#0c0b12",
    // Android 15+ draws apps under the status and navigation bars (targetSdk 35+). "auto" gives the
    // WebView margins equal to those bars there - the look of Android 14 and earlier, where nothing
    // changes - so headers and the bottom navigation are never hidden. When the reader hides the
    // bars (immersive), their insets are zero and the page still uses the whole screen.
    adjustMarginsForEdgeToEdge: "auto",
  },
};

export default config;
