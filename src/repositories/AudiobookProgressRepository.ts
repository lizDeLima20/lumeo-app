import { IndexedDbService, STORE_NAMES } from "../services/IndexedDbService";

export interface AudiobookProgress { audiobookId: string; positionSeconds: number; durationSeconds?: number; updatedAt: string; }

export class AudiobookProgressRepository {
  public constructor(private readonly database: IndexedDbService) {}
  public async get(audiobookId: string): Promise<AudiobookProgress | null> {
    return await this.database.request<AudiobookProgress | undefined>(STORE_NAMES.audiobookProgress, "readonly", store => store.get(audiobookId)) ?? null;
  }
  public async save(value: AudiobookProgress): Promise<void> { await this.database.request(STORE_NAMES.audiobookProgress, "readwrite", store => store.put(value)); }
  /** The chapter listened to last (the most recent saved position), among `ids` when given. */
  public async latest(ids?: ReadonlySet<string>): Promise<AudiobookProgress | null> {
    const all = await this.database.request<AudiobookProgress[]>(STORE_NAMES.audiobookProgress, "readonly", store => store.getAll());
    return latestProgress(all ?? [], ids);
  }
}

export function latestProgress(values: readonly AudiobookProgress[], ids?: ReadonlySet<string>): AudiobookProgress | null {
  let best: AudiobookProgress | null = null;
  for (const value of values) if ((!ids || ids.has(value.audiobookId)) && (!best || value.updatedAt > best.updatedAt)) best = value;
  return best;
}
