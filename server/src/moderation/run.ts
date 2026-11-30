import { HttpDriveSource, ModerationWorker, type Sql } from "./ModerationWorker.js";

/**
 * The moderation worker as a long-running process (Cloud Run job or a small VPS, see
 * docs/COMMUNITY_MODERATION.md §8). NOT DEPLOYED. Needs, as secrets of that machine only:
 *   SUPABASE_DB_URL       the database (pooler, transaction mode)
 *   DRIVE_PUBLIC_API_KEY  a Drive API key restricted to the Drive API (public files' metadata and downloads)
 * and `npm i postgres` there. It never publishes; files are held in memory only while checked.
 */
async function main(): Promise<void> {
  const url = process.env.SUPABASE_DB_URL ?? "", key = process.env.DRIVE_PUBLIC_API_KEY ?? "";
  if (!url || !key) { console.error(JSON.stringify({ event: "MODERATION_NOT_CONFIGURED" })); process.exit(2); }
  const driver = "postgres"; // resolved at run time on the worker machine only
  const postgres = (await import(driver)).default as (url: string, options: Record<string, unknown>) => { unsafe(text: string, params?: unknown[]): Promise<unknown[]>; begin<T>(work: (tx: unknown) => Promise<T>): Promise<T> };
  const client = postgres(url, { max: 4, prepare: false });
  const wrap = (runner: { unsafe(text: string, params?: unknown[]): Promise<unknown[]> }): Sql => ({
    query: async <T>(text: string, params: readonly unknown[] = []) => await runner.unsafe(text, [...params]) as T[],
    transaction: work => client.begin(tx => work(wrap(tx as typeof client))),
  });
  const worker = new ModerationWorker({ sql: wrap(client), drive: new HttpDriveSource(key) });
  let lastSchedule = 0;
  for (;;) {
    if (Date.now() - lastSchedule > 10 * 60_000) { await worker.scheduleRechecks().catch(() => 0); lastSchedule = Date.now(); }
    const worked = await worker.runOnce().catch(() => false);
    if (!worked) await new Promise(resolve => setTimeout(resolve, 15_000));
  }
}

void main();
