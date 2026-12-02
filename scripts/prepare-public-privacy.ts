import { readFile } from "node:fs/promises";
import { PUBLIC_ANDROID_PRIVACY } from "./public-privacy-content";
import { renderPublicPrivacy } from "./public-privacy";
import { PrivacyOnlyPackage } from "./PrivacyOnlyPackage";

// This is a policy-only overlay for the verified production source, not a Vercel deployment.
// Never include the current Android app's unrelated changes in the legacy web release.
const root = new URL("../", import.meta.url);
const output = new URL("artifacts/privacy-only-publication/", root);
const html = renderPublicPrivacy(PUBLIC_ANDROID_PRIVACY);
const source = await readFile(new URL("scripts/public-privacy-content.ts", root), "utf8");
await new PrivacyOnlyPackage(html, source).write(output);
console.log(`Pacote local da política preparado: ${output.pathname}`);
console.log("Produção: bloqueada até resolver as pendências registradas no manifest.json.");
