import type { PrivacyPolicy } from "../src/i18n/PrivacyPolicyContent";

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

/** Pre-renders the existing /privacy URL without booting the library or its login. */
export function renderPublicPrivacy(policy: PrivacyPolicy): string {
  const sections = policy.sections.map(section => `<section><h2>${escapeHtml(section.heading)}</h2>${section.paragraphs.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`).join("\n")}</section>`).join("\n");
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="description" content="Política de Privacidade do Lumeo Android: conta, arquivos, Google Drive, Premium e anúncios.">
  <link rel="canonical" href="https://lumeo-livros.vercel.app/privacy">
  <title>${escapeHtml(policy.title)}</title>
  <style>
    :root{color-scheme:light;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#292335;background:#f7f6fb}
    *{box-sizing:border-box}body{margin:0;font-size:1rem;line-height:1.7}header,main,footer{width:min(100% - 2rem,52rem);margin-inline:auto}
    header{padding-block:1.25rem;border-bottom:1px solid #ded8e8}nav{display:flex;flex-wrap:wrap;align-items:center;gap:1rem}a{color:#533294;text-underline-offset:.2em;overflow-wrap:anywhere}
    .brand{font-size:1.4rem;font-weight:800;text-decoration:none;margin-right:auto}main{padding-block:2rem 3rem}h1{font-size:clamp(1.8rem,6vw,2.5rem);line-height:1.2;color:#35204f;margin:0 0 1rem}
    h2{font-size:1.25rem;line-height:1.4;color:#35204f;margin:2rem 0 .75rem}p{margin:0 0 .9rem;overflow-wrap:anywhere}.updated{color:#655d71}.intro{font-size:1.1rem}
    footer{padding-block:1.25rem;border-top:1px solid #ded8e8}a:focus-visible{outline:3px solid #9d71d1;outline-offset:4px;border-radius:2px}
  </style>
</head>
<body>
  <header><nav aria-label="Navegação"><a class="brand" href="/">Lumeo Android</a><a href="/login">Entrar no site</a></nav></header>
  <main id="conteudo"><h1>${escapeHtml(policy.title)}</h1><p class="updated">${escapeHtml(policy.updated)}</p><p class="intro">${escapeHtml(policy.intro)}</p>
${sections}
  </main>
  <footer><a href="mailto:delima20k@gmail.com">Contato e suporte: delima20k@gmail.com</a> · <a href="/">Voltar ao Lumeo</a></footer>
</body>
</html>
`;
}
