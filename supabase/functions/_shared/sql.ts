/**
 * The database as the functions use it: parameterized queries and transactions. In Supabase it is
 * postgres.js on SUPABASE_DB_URL (postgres.ts); in the tests, PGlite running the same migration.
 * The premium schema is private: it is not exposed by Supabase's Data API, so only these functions
 * (connected as the database owner) read or write it.
 */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<T[]>;
  transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
}

export const iso = (ms: number): string => new Date(ms).toISOString();
/** A timestamp column as milliseconds (postgres.js and PGlite return Date; a string is parsed). */
export const millis = (value: unknown): number | null => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number") { const parsed = new Date(value).getTime(); return Number.isFinite(parsed) ? parsed : null; }
  return null;
};

/** Serializes every write of one account, so a deletion request and a purchase never interleave. */
export async function lockAccount(sql: Sql, uid: string): Promise<void> {
  await sql.query("select pg_advisory_xact_lock(hashtextextended($1, 7))", [`lumeo-account:${uid}`]);
}
