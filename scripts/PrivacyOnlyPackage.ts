import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

/**
 * The policy-only publication package (artifacts/privacy-only-publication): privacy.html, the two
 * /privacy routes, the manifest and the README. Built in memory from the rendered policy and its
 * source, so the CLI (scripts/prepare-public-privacy.ts) writes it and the tests check the very same
 * files without depending on a folder generated on one machine. Never a deployment.
 */
export class PrivacyOnlyPackage {
  public static readonly ROUTES = [{ source: "/privacy", destination: "/privacy.html" }, { source: "/privacy/", destination: "/privacy.html" }] as const;

  public constructor(private readonly html: string, private readonly source: string) {}

  private static sha256(value: string): string { return createHash("sha256").update(value).digest("hex"); }

  /** Every file of the package, by name. */
  public files(): Record<"privacy.html" | "route-changes.json" | "manifest.json" | "README.md", string> {
    const html = this.html;
    return {
      "privacy.html": html,
      "route-changes.json": JSON.stringify({ prependRewrites: PrivacyOnlyPackage.ROUTES }, null, 2) + "\n",
      "manifest.json": JSON.stringify({
        targetUrl: "https://lumeo-livros.vercel.app/privacy",
        locale: "pt-BR",
        source: "scripts/public-privacy-content.ts",
        basedOn: "src/i18n/PrivacyPolicyContent.ts (reviewed Android policy; unapproved feature claims excluded)",
        sourceSha256: PrivacyOnlyPackage.sha256(this.source),
        htmlSha256: PrivacyOnlyPackage.sha256(html),
        scope: "public-privacy-only",
        allowedFiles: ["privacy.html", "route-changes.json", "manifest.json", "README.md"],
        bytes: Buffer.byteLength(html),
        readyForProduction: false,
        blockers: ["Confirmar identificação jurídica do responsável pelo tratamento", "Confirmar retenção e procedimento de atendimento aos direitos sem inventar prazos", "Revisar o HTML final", "Obter a fonte exata do site publicado preservando login e demais rotas", "Obter autorização explícita antes de publicar"],
        deploymentPerformed: false,
      }, null, 2) + "\n",
      "README.md": `# Política de Privacidade — somente preparação local\n\nDestino único: https://lumeo-livros.vercel.app/privacy. Nome público: Lumeo Android. Contato: delima20k@gmail.com. Nada publicado.\n\nEsta pasta contém somente privacy.html, route-changes.json, manifest.json e README.md. Não inclui aplicativo, Firebase, biblioteca, página de exclusão, vídeos ou páginas comerciais.\n\nNão fazer deploy desta pasta como um site independente nem da árvore de trabalho atual. Após autorização e revisão do conteúdo, aplicar SOMENTE privacy.html na pasta pública da fonte exata do site existente e mesclar as duas regras de /privacy antes do fallback SPA. Preservar todas as outras rotas, login, assets, funções e configuração do site.\n\nO arquivo route-changes.json é orientação de integração, não substituto do vercel.json completo. Se as duas regras já existirem na fonte de produção, não duplicá-las.\n\nLer docs/PRIVACY_PUBLICATION.md e docs/PRIVACY_SCOPE_REPORT.md. O pacote antigo artifacts/privacy-publication contém itens fora do escopo e NÃO deve ser usado.\n\nPendências: identificação jurídica, retenção e procedimento efetivo de atendimento precisam de confirmação. A política não promete recursos de exclusão/migração não aprovados. manifest.json mantém readyForProduction=false e deploymentPerformed=false.\n`,
    };
  }

  /** Writes the package into a folder (created if needed). */
  public async write(folder: URL): Promise<void> {
    await mkdir(folder, { recursive: true });
    for (const [name, content] of Object.entries(this.files())) await writeFile(new URL(name, folder), content, "utf8");
  }
}
