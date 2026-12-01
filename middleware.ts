/**
 * Vercel Routing Middleware, only for the address "/": on lumeoreader.com the root is Lumeo's
 * public home page (public/home.html: what the app does, privacy, support), the page Google's
 * OAuth brand verification reads. Every other host - lumeo-livros.vercel.app, which the Android
 * app and the original site use - continues exactly as before (the web app at "/").
 * The same page is also at /sobre on every host (vercel.json).
 */
export const config = { matcher: "/" };

export const HOME_HOSTS: ReadonlySet<string> = new Set(["lumeoreader.com", "www.lumeoreader.com"]);

export default function middleware(request: Request): Response {
  const host = new URL(request.url).hostname.toLowerCase();
  if (!HOME_HOSTS.has(host)) return new Response(null, { headers: { "x-middleware-next": "1" } });
  return new Response(null, { headers: { "x-middleware-rewrite": new URL("/home.html", request.url).toString() } });
}
