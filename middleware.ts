/**
 * Vercel Routing Middleware, only for the address "/".
 *
 * lumeoreader.com is becoming the Lumeo Web itself, with the institutional page at /sobre. While
 * Google's OAuth verification is under way, the root of lumeoreader.com must stay the public home
 * page registered there (public/home.html: what the app does, privacy, support). The switch is one
 * environment variable, so it is flipped only after the verification, with no new code:
 * - LUMEO_ROOT unset (today): the root of lumeoreader.com (and www) is the home page;
 * - LUMEO_ROOT=app: the root of lumeoreader.com is the web app, like every other address.
 * Every other host - lumeo-livros.vercel.app, which the Android app and the original site use -
 * continues exactly as before (the web app at "/"). /sobre is the home page on every host
 * (vercel.json). Procedure: docs/DOMINIO_LUMEOREADER.md, "Transição".
 */
export const config = { matcher: "/" };

export const HOME_HOSTS: ReadonlySet<string> = new Set(["lumeoreader.com", "www.lumeoreader.com"]);

type Env = Readonly<Record<string, string | undefined>>;
const environment = (): Env => (typeof process !== "undefined" && process.env ? process.env : {});

/** What "/" shows on a host: the public home page, or the app. */
export function rootTarget(host: string, env: Env = environment()): "home" | "app" {
  if (!HOME_HOSTS.has(host.toLowerCase())) return "app";
  return env.LUMEO_ROOT?.trim().toLowerCase() === "app" ? "app" : "home";
}

export default function middleware(request: Request): Response {
  const url = new URL(request.url);
  if (rootTarget(url.hostname) === "app") return new Response(null, { headers: { "x-middleware-next": "1" } });
  return new Response(null, { headers: { "x-middleware-rewrite": new URL("/home.html", request.url).toString() } });
}
