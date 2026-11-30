/**
 * Public pages of the Comunidade Lumeo: an approved work (/obra/<id>) and an author (/autor/<id>),
 * readable without signing in and shareable by link. Plain HTML from the server, so WhatsApp, social
 * networks and search engines see the title, synopsis and cover (Open Graph). No script: the page
 * links to the Lumeo Web and to the Android app on Google Play.
 *
 * Everything that comes from an author is escaped. Only what the server's public routes return
 * is shown (published works of active authors).
 */
export const LUMEO_PLAY_URL = "https://play.google.com/store/apps/details?id=com.lumeo.reader";

export interface PublicWork {
  id: string; kind: "book" | "comic"; title: string; synopsis: string; genre: string; language: string; coverUrl: string | null;
  authorUid: string; authorName: string; aiUsage: "none" | "assisted" | "generated"; likes: number; publishedAt: string | null;
}
export interface PublicAuthor { uid: string; penName: string; bio: string; photoUrl: string | null }
export type PublicLocale = "pt-BR" | "pt-PT" | "en-US" | "es";

const TEXT: Readonly<Record<PublicLocale, Record<string, string>>> = {
  "pt-BR": { book: "Livro", comic: "HQ", by: "de", open: "Ler no Lumeo", install: "Baixar o Lumeo para Android", community: "Comunidade Lumeo", works: "Obras", none: "sem IA", assisted: "com ajuda de IA", generated: "gerada por IA", made: "Criação", notFound: "Esta página não está disponível.", notFoundHelp: "A obra pode ter sido retirada pelo autor ou ainda estar em revisão.", unavailable: "A Comunidade está indisponível agora. Tente de novo em instantes.", noWorks: "Nenhuma obra publicada ainda." },
  "pt-PT": { book: "Livro", comic: "BD", by: "de", open: "Ler no Lumeo", install: "Descarregar o Lumeo para Android", community: "Comunidade Lumeo", works: "Obras", none: "sem IA", assisted: "com ajuda de IA", generated: "gerada por IA", made: "Criação", notFound: "Esta página não está disponível.", notFoundHelp: "A obra pode ter sido retirada pelo autor ou ainda estar em revisão.", unavailable: "A Comunidade está indisponível agora. Tente novamente dentro de instantes.", noWorks: "Ainda nenhuma obra publicada." },
  "en-US": { book: "Book", comic: "Comic", by: "by", open: "Read in Lumeo", install: "Get Lumeo for Android", community: "Lumeo Community", works: "Works", none: "without AI", assisted: "with AI assistance", generated: "AI-generated", made: "Made", notFound: "This page is not available.", notFoundHelp: "The work may have been withdrawn by its author or still be in review.", unavailable: "The Community is unavailable right now. Please try again shortly.", noWorks: "No published works yet." },
  es: { book: "Libro", comic: "Cómic", by: "de", open: "Leer en Lumeo", install: "Descargar Lumeo para Android", community: "Comunidad Lumeo", works: "Obras", none: "sin IA", assisted: "con ayuda de IA", generated: "generada por IA", made: "Creación", notFound: "Esta página no está disponible.", notFoundHelp: "La obra puede haber sido retirada por su autor o seguir en revisión.", unavailable: "La Comunidad no está disponible ahora. Inténtalo de nuevo en unos instantes.", noWorks: "Todavía no hay obras publicadas." },
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

/** JSON inside <script type="application/ld+json">: "<" escaped so the text can never close the tag. */
function ldJson(value: unknown): string { return JSON.stringify(value).replace(/</g, "\\u003c"); }

/** An image address the page may show: https on Google's image hosts only (as the server validated). */
function safeImage(url: string | null): string | null {
  if (!url) return null;
  try { const parsed = new URL(url); return parsed.protocol === "https:" && /(^|\.)(googleusercontent\.com|drive\.google\.com|drive\.usercontent\.google\.com)$/.test(parsed.hostname) ? parsed.href : null; }
  catch { return null; }
}

export function localeOf(value: string | null | undefined): PublicLocale {
  return value === "pt-PT" || value === "en-US" || value === "es" ? value : value?.startsWith("en") ? "en-US" : value?.startsWith("es") ? "es" : "pt-BR";
}

function shell(locale: PublicLocale, head: string, body: string): string {
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${head}
<link rel="icon" href="/icons/icon-192.png">
<style>
:root{color-scheme:light dark;--bg:#f7f7fb;--fg:#24212f;--muted:#6e697b;--card:#fff;--line:#e5e2ee;--primary:#5946b2;--on-primary:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#100e16;--fg:#f4f1ff;--muted:#aaa4bb;--card:#1b1823;--line:#332e40;--primary:#a894ff;--on-primary:#161020}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:min(100%,56rem);margin:0 auto;padding:1.25rem 1rem 3rem}
.brand{display:inline-block;margin-bottom:1rem;color:var(--primary);font-weight:800;text-decoration:none;letter-spacing:.06em;text-transform:uppercase;font-size:.8rem}
.work{display:grid;grid-template-columns:minmax(0,13rem) minmax(0,1fr);gap:1.25rem;align-items:start}
.cover{width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:.4rem;background:linear-gradient(150deg,#3b2f78,#151022);box-shadow:0 .6rem 1.4rem rgba(0,0,0,.2)}
.cover-fallback{display:grid;place-items:center;padding:1rem;color:#f7f3ff;font:700 1.1rem Georgia,serif;text-align:center}
h1{margin:.2rem 0 .4rem;font-size:clamp(1.6rem,6vw,2.4rem);line-height:1.12;overflow-wrap:anywhere}
.meta{margin:0 0 .6rem;color:var(--muted);font-size:.92rem}.meta a{color:inherit}
.synopsis{white-space:pre-line;overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:.6rem;margin:1.2rem 0}
.button{display:inline-flex;align-items:center;min-height:2.8rem;padding:.7rem 1.1rem;border-radius:.6rem;font-weight:750;text-decoration:none}
.primary{background:var(--primary);color:var(--on-primary)}.secondary{border:1px solid var(--line);background:var(--card);color:var(--fg)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:1rem;margin-top:1rem}
.card{display:grid;gap:.4rem;color:inherit;text-decoration:none}.card span{font-weight:700;overflow-wrap:anywhere}
.avatar{width:5rem;height:5rem;border-radius:50%;object-fit:cover;background:var(--primary)}
@media (max-width:34rem){.work{grid-template-columns:minmax(0,1fr)}.cover{width:min(100%,15rem)}}
</style>
</head>
<body><main><a class="brand" href="/community">${escapeHtml(TEXT[locale].community!)}</a>${body}</main></body>
</html>`;
}

function cover(work: Pick<PublicWork, "coverUrl" | "title">, className = "cover"): string {
  const url = safeImage(work.coverUrl);
  return url ? `<img class="${className}" src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer" loading="lazy">`
    : `<div class="${className} cover-fallback">${escapeHtml(work.title)}</div>`;
}

/** /obra/<id>: the work's card, its author, and the two ways in (the Lumeo Web, the Android app). */
export function renderWorkPage(work: PublicWork, origin: string): string {
  const t = TEXT[localeOf(work.language)], url = `${origin}/obra/${encodeURIComponent(work.id)}`, image = safeImage(work.coverUrl);
  const description = work.synopsis.replace(/\s+/g, " ").trim().slice(0, 200);
  const head = [
    `<title>${escapeHtml(work.title)} — ${escapeHtml(work.authorName)} · Lumeo</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    `<meta property="og:type" content="book"><meta property="og:site_name" content="Lumeo">`,
    `<meta property="og:title" content="${escapeHtml(work.title)} — ${escapeHtml(work.authorName)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    image ? `<meta property="og:image" content="${escapeHtml(image)}"><meta name="twitter:card" content="summary_large_image">` : `<meta name="twitter:card" content="summary">`,
    `<script type="application/ld+json">${ldJson({ "@context": "https://schema.org", "@type": work.kind === "comic" ? "ComicStory" : "Book", name: work.title, author: { "@type": "Person", name: work.authorName }, description, inLanguage: work.language, url, ...(image ? { image } : {}) })}</script>`,
  ].join("\n");
  const body = `<article class="work">${cover(work)}<div>
<h1>${escapeHtml(work.title)}</h1>
<p class="meta">${escapeHtml(work.kind === "comic" ? t.comic! : t.book!)} · ${escapeHtml(t.by!)} <a href="/autor/${encodeURIComponent(work.authorUid)}">${escapeHtml(work.authorName)}</a> · ${escapeHtml(t.made!)}: ${escapeHtml(t[work.aiUsage] ?? t.none!)} · ♥ ${Number(work.likes) || 0}</p>
<p class="synopsis">${escapeHtml(work.synopsis)}</p>
<div class="actions"><a class="button primary" href="/community-work?id=${encodeURIComponent(work.id)}">${escapeHtml(t.open!)}</a><a class="button secondary" href="${LUMEO_PLAY_URL}" rel="noopener">${escapeHtml(t.install!)}</a></div>
</div></article>`;
  return shell(localeOf(work.language), head, body);
}

/** /autor/<id>: the author's public profile and published works. */
export function renderAuthorPage(author: PublicAuthor, works: readonly PublicWork[], origin: string, language: string): string {
  const locale = localeOf(language), t = TEXT[locale], url = `${origin}/autor/${encodeURIComponent(author.uid)}`, photo = safeImage(author.photoUrl);
  const head = [`<title>${escapeHtml(author.penName)} · Lumeo</title>`, `<meta name="description" content="${escapeHtml(author.bio.slice(0, 200))}">`, `<link rel="canonical" href="${escapeHtml(url)}">`,
    `<meta property="og:type" content="profile"><meta property="og:site_name" content="Lumeo"><meta property="og:title" content="${escapeHtml(author.penName)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`, photo ? `<meta property="og:image" content="${escapeHtml(photo)}">` : ""].join("\n");
  const cards = works.map(work => `<a class="card" href="/obra/${encodeURIComponent(work.id)}">${cover(work)}<span>${escapeHtml(work.title)}</span></a>`).join("");
  const body = `${photo ? `<img class="avatar" src="${escapeHtml(photo)}" alt="" referrerpolicy="no-referrer">` : ""}
<h1>${escapeHtml(author.penName)}</h1>${author.bio ? `<p class="synopsis">${escapeHtml(author.bio)}</p>` : ""}
<div class="actions"><a class="button secondary" href="${LUMEO_PLAY_URL}" rel="noopener">${escapeHtml(t.install!)}</a></div>
<h2>${escapeHtml(t.works!)}</h2>${works.length ? `<div class="grid">${cards}</div>` : `<p class="meta">${escapeHtml(t.noWorks!)}</p>`}`;
  return shell(locale, head, body);
}

/** Not found (never published, withdrawn, in review) or the service unavailable. */
export function renderMessagePage(language: string, kind: "notFound" | "unavailable"): string {
  const locale = localeOf(language), t = TEXT[locale];
  return shell(locale, `<title>Lumeo</title><meta name="robots" content="noindex">`,
    `<h1>${escapeHtml(kind === "notFound" ? t.notFound! : t.unavailable!)}</h1>${kind === "notFound" ? `<p class="meta">${escapeHtml(t.notFoundHelp!)}</p>` : ""}
<div class="actions"><a class="button primary" href="/community">${escapeHtml(t.community!)}</a><a class="button secondary" href="${LUMEO_PLAY_URL}" rel="noopener">${escapeHtml(t.install!)}</a></div>`);
}

/**
 * The Vercel function's work: id checked, the server's public route asked (5 s), the page sent with
 * cache headers. Errors never show details. `fetcher` is injected so it is tested without network.
 */
export async function publicPageResponse(input: { type: string | null; id: string | null; origin: string; acceptLanguage: string | null; server: string }, fetcher: typeof fetch = fetch):
  Promise<{ status: number; body: string; headers: Record<string, string> }> {
  const html = { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff" };
  const language = localeOf((input.acceptLanguage ?? "").split(",")[0]?.trim());
  const type = input.type === "work" || input.type === "author" ? input.type : null, id = input.id ?? "";
  if (!type || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || !input.server) return { status: 404, body: renderMessagePage(language, "notFound"), headers: { ...html, "cache-control": "public, max-age=60" } };
  let response: Response;
  try {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 5_000);
    try { response = await fetcher(`${input.server}/community/public/${type}/${encodeURIComponent(id)}`, { signal: controller.signal }); } finally { clearTimeout(timer); }
  } catch { return { status: 503, body: renderMessagePage(language, "unavailable"), headers: { ...html, "cache-control": "no-store" } }; }
  if (response.status === 404) return { status: 404, body: renderMessagePage(language, "notFound"), headers: { ...html, "cache-control": "public, max-age=60, s-maxage=60" } };
  if (!response.ok) return { status: 503, body: renderMessagePage(language, "unavailable"), headers: { ...html, "cache-control": "no-store" } };
  const data = await response.json() as { work?: PublicWork; author?: PublicAuthor; works?: PublicWork[] };
  const body = type === "work" && data.work ? renderWorkPage(data.work, input.origin)
    : type === "author" && data.author ? renderAuthorPage(data.author, data.works ?? [], input.origin, language) : null;
  if (!body) return { status: 503, body: renderMessagePage(language, "unavailable"), headers: { ...html, "cache-control": "no-store" } };
  return { status: 200, body, headers: { ...html, "cache-control": "public, max-age=120, s-maxage=600, stale-while-revalidate=86400" } };
}
