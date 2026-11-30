import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PUBLIC_ANDROID_PRIVACY } from "./public-privacy-content";
import { renderPublicPrivacy } from "./public-privacy";

// This is a policy-only overlay for the verified production source, not a Vercel deployment.
// Never include the current Android app's unrelated changes in the legacy web release.
const root = new URL("../", import.meta.url);
const output = new URL("artifacts/privacy-only-publication/", root);
const html = renderPublicPrivacy(PUBLIC_ANDROID_PRIVACY);
const source = await readFile(new URL("scripts/public-privacy-content.ts", root), "utf8");
const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
await mkdir(output, { recursive: true });
await writeFile(new URL("privacy.html", output), html, "utf8");
await writeFile(new URL("route-changes.json", output), JSON.stringify({ prependRewrites: [
  { source: "/privacy", destination: "/privacy.html" },
  { source: "/privacy/", destination: "/privacy.html" },
] }, null, 2) + "\n", "utf8");
await writeFile(new URL("manifest.json", output), JSON.stringify({
  targetUrl: "https://lumeo-livros.vercel.app/privacy",
  locale: "pt-BR",
  source: "scripts/public-privacy-content.ts",
  basedOn: "src/i18n/PrivacyPolicyContent.ts (reviewed Android policy; unapproved feature claims excluded)",
  sourceSha256: sha256(source),
  htmlSha256: sha256(html),
  scope: "public-privacy-only",
  allowedFiles: ["privacy.html", "route-changes.json", "manifest.json", "README.md"],
  bytes: Buffer.byteLength(html),
  readyForProduction: false,
  blockers: ["Confirmar identificação jurídica do responsável pelo tratamento", "Confirmar retenção e procedimento de atendimento aos direitos sem inventar prazos", "Revisar o HTML final", "Obter a fonte exata do site publicado preservando login e demais rotas", "Obter autorização explícita antes de publicar"],
  deploymentPerformed: false,
}, null, 2) + "\n", "utf8");
await writeFile(new URL("README.md", output), `# Política de Privacidade — somente preparação local\n\nDestino único: https://lumeo-livros.vercel.app/privacy. Nome público: Lumeo Android. Contato: delima20k@gmail.com. Nada publicado.\n\nEsta pasta contém somente privacy.html, route-changes.json, manifest.json e README.md. Não inclui aplicativo, Firebase, biblioteca, página de exclusão, vídeos ou páginas comerciais.\n\nNão fazer deploy desta pasta como um site independente nem da árvore de trabalho atual. Após autorização e revisão do conteúdo, aplicar SOMENTE privacy.html na pasta pública da fonte exata do site existente e mesclar as duas regras de /privacy antes do fallback SPA. Preservar todas as outras rotas, login, assets, funções e configuração do site.\n\nO arquivo route-changes.json é orientação de integração, não substituto do vercel.json completo. Se as duas regras já existirem na fonte de produção, não duplicá-las.\n\nLer docs/PRIVACY_PUBLICATION.md e docs/PRIVACY_SCOPE_REPORT.md. O pacote antigo artifacts/privacy-publication contém itens fora do escopo e NÃO deve ser usado.\n\nPendências: identificação jurídica, retenção e procedimento efetivo de atendimento precisam de confirmação. A política não promete recursos de exclusão/migração não aprovados. manifest.json mantém readyForProduction=false e deploymentPerformed=false.\n`, "utf8");
console.log(`Pacote local da política preparado: ${output.pathname}`);
console.log("Produção: bloqueada até resolver as pendências registradas no manifest.json.");
