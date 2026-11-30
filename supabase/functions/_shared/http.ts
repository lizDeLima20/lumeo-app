import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";

/**
 * Answers of Lumeo's functions. Errors carry the same status names the app already knew from
 * Firebase callable functions (FAILED_PRECONDITION, UNAVAILABLE...), so its messages stay as they are.
 */
export type ErrorStatus = "INVALID_ARGUMENT" | "UNAUTHENTICATED" | "PERMISSION_DENIED" | "NOT_FOUND" | "FAILED_PRECONDITION" | "RESOURCE_EXHAUSTED" | "UNAVAILABLE" | "INTERNAL";
const HTTP_STATUS: Record<ErrorStatus, number> = {
  INVALID_ARGUMENT: 400, UNAUTHENTICATED: 401, PERMISSION_DENIED: 403, NOT_FOUND: 404,
  FAILED_PRECONDITION: 412, RESOURCE_EXHAUSTED: 429, UNAVAILABLE: 503, INTERNAL: 500,
};

export class ApiError extends Error {
  public constructor(public readonly status: ErrorStatus, message: string) { super(message); }
}

export type Log = (event: string, data?: Record<string, unknown>) => void;
/** Structured lines for Supabase's logs: an event name and counts or codes, never tokens or e-mails. */
export const consoleLog: Log = (event, data) => console.log(JSON.stringify({ event, ...data }));

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

export function failure(error: unknown, log: Log): Response {
  if (error instanceof ApiError) return json({ error: { status: error.status, message: error.message } }, HTTP_STATUS[error.status]);
  log("INTERNAL_ERROR", { reason: error instanceof Error ? error.name : "unknown" });
  return json({ error: { status: "INTERNAL", message: "INTERNAL" } }, 500);
}

/** The part of the path after the function's name: "/functions/v1/premium/verify" -> "/verify". */
export function route(request: Request, name: string): string {
  const parts = new URL(request.url).pathname.split("/").filter(Boolean), at = parts.indexOf(name);
  return at < 0 ? "/" : `/${parts.slice(at + 1).join("/")}`;
}

/** The request's JSON object (an empty body is an empty object); anything else is refused. */
export async function body(request: Request, limit = 16_384): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > limit) throw new ApiError("INVALID_ARGUMENT", "BODY_TOO_LARGE");
  if (!text.trim()) return {};
  try {
    const value = JSON.parse(text) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* refused below */ }
  throw new ApiError("INVALID_ARGUMENT", "INVALID_JSON");
}

/** Compares a secret header without revealing, through timing, how much of it matched. A secret
 *  shorter than 32 characters counts as not configured: the endpoint stays closed. */
export function secretMatches(sent: string | null, expected: string): boolean {
  if (expected.length < 32) throw new ApiError("UNAVAILABLE", "NOT_CONFIGURED");
  const a = Buffer.from(sent ?? ""), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
