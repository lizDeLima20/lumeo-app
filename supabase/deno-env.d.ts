// What the Edge Functions use from Deno's runtime, for type-checking with tsc (Supabase runs Deno).
declare namespace Deno {
  function serve(handler: (request: Request) => Response | Promise<Response>): unknown;
  const env: { get(name: string): string | undefined };
}

declare module "npm:postgres@3.4.9" {
  interface Connection {
    unsafe(query: string, params?: never[]): Promise<unknown>;
    begin<T>(work: (transaction: Connection) => Promise<T>): Promise<T>;
  }
  export default function postgres(url: string, options?: Record<string, unknown>): Connection;
}
