import { Capacitor, registerPlugin, type Plugin } from "@capacitor/core";

interface LumeoReviewPlugin extends Plugin { request(): Promise<{ flow: "finished" | "unavailable" | "no-activity" }>; }
const NativeReview = registerPlugin<LumeoReviewPlugin>("LumeoReview");

/**
 * Asks Google Play for its review sheet after a finished book, comic or audiobook (In-App Review API).
 *
 * Google decides whether it appears and never tells whether the person rated: Lumeo does not ask for a
 * rating of its own, does not try to find out, and gives nothing in exchange. Whatever happens - shown,
 * not shown, not available (an install outside Play, no Play Store, the web) - it resolves, at the
 * latest after `waitMs`, and the flow after it goes on.
 */
export class PlayInAppReview {
  public static readonly waitMs = 60_000;

  public static get available(): boolean {
    return typeof window !== "undefined" && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LumeoReview");
  }

  public static async request(waitMs = PlayInAppReview.waitMs): Promise<"finished" | "unavailable"> {
    if (!PlayInAppReview.available) return "unavailable";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"unavailable">(resolve => { timer = setTimeout(() => resolve("unavailable"), waitMs); });
    try {
      return await Promise.race([NativeReview.request().then(value => value.flow === "finished" ? "finished" as const : "unavailable" as const, () => "unavailable" as const), late]);
    } finally { clearTimeout(timer); }
  }
}
