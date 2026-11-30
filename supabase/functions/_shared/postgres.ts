import postgres from "npm:postgres@3.4.9";
import type { Sql } from "./sql.ts";

/** The database through SUPABASE_DB_URL, which Supabase gives every Edge Function. */
export function postgresSql(url: string): Sql {
  const client = postgres(url, { max: 3, prepare: false, idle_timeout: 20 });
  const wrap = (connection: typeof client): Sql => ({
    query: async <T>(text: string, params: readonly unknown[] = []) => await connection.unsafe(text, params as never[]) as unknown as T[],
    transaction: work => client.begin(transaction => work(wrap(transaction as unknown as typeof client))) as Promise<never>,
  });
  return wrap(client);
}

export const env = (name: string): string => Deno.env.get(name)?.trim() ?? "";
