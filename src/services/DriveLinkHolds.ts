import { NO_HOLD, type UsageHold } from "../monetization/RewardGate";

/**
 * The video watched for each new Drive link still being read. It is spent once, when the folder
 * is read, and given back once, only when Drive says the folder cannot be read. A dropped
 * connection does neither: the link stays, is read as soon as it can be, and no second video is
 * asked for. If the app closes first, the server gives the reservation back by itself.
 */
export class DriveLinkHolds {
  private readonly holds = new Map<string, UsageHold>();

  public add(sourceId: string, hold: UsageHold): void { if (hold !== NO_HOLD) this.holds.set(sourceId, hold); }
  public has(sourceId: string): boolean { return this.holds.has(sourceId); }
  public ids(): string[] { return [...this.holds.keys()]; }

  /** The folder was read: the video is spent. */
  public async read(sourceId: string): Promise<void> { await this.take(sourceId)?.commit(); }

  /** Drive refused the folder: the video is given back. True when this link must be taken out. */
  public async refused(sourceId: string): Promise<boolean> {
    const hold = this.take(sourceId);
    if (!hold) return false;
    await hold.release();
    return true;
  }

  // Taken out before it is settled, so two endings can never settle it twice.
  private take(sourceId: string): UsageHold | undefined {
    const hold = this.holds.get(sourceId);
    this.holds.delete(sourceId);
    return hold;
  }
}
