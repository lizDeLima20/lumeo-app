import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PUBLIC_ANDROID_PRIVACY } from "./public-privacy-content";
import { renderPublicPrivacy } from "./public-privacy";

const output = new URL("../public/privacy.html", import.meta.url);
await writeFile(output, renderPublicPrivacy(PUBLIC_ANDROID_PRIVACY), "utf8");
console.log(`Política da rota /privacy preparada em ${fileURLToPath(output)}.`);
