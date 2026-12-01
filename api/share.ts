import type { IncomingMessage, ServerResponse } from "node:http";
import { publicPageResponse } from "../server/src/publicPages/PublicPageRenderer.js";

/**
 * Public pages of the Comunidade Lumeo (/obra/<id>, /autor/<id>, rewritten here by vercel.json).
 * Reads only the Community's public route (published works of active authors) and renders plain
 * HTML for links, previews and search. NOT DEPLOYED until authorized (docs/LUMEO_WEB.md, step 5).
 */
const PUBLIC_ORIGIN = /^https:\/\/[a-z0-9.-]+$/.test(process.env.LUMEO_PUBLIC_URL ?? "") ? process.env.LUMEO_PUBLIC_URL! : "https://lumeoreader.com";
const SERVER = (process.env.LUMEO_SERVER_URL ?? "https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1").replace(/\/$/, "");

export default async function share(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? "/", "http://localhost");
  // One canonical address for every public page (links, previews, search), whichever domain served it:
  // lumeoreader.com, or LUMEO_PUBLIC_URL. Never the request's Host header.
  const origin = PUBLIC_ORIGIN;
  const page = await publicPageResponse({ type: url.searchParams.get("type"), id: url.searchParams.get("id"), origin,
    acceptLanguage: typeof request.headers["accept-language"] === "string" ? request.headers["accept-language"] : null, server: SERVER });
  response.writeHead(page.status, page.headers);
  response.end(request.method === "HEAD" ? undefined : page.body);
}
