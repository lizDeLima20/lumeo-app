import type { PremiumState } from "../monetization/PremiumManager";

/**
 * The discreet gold PREMIUM mark: beside "Lumeo" in the header, beside Voltar in the book and comic
 * readers, and in the audiobook player. Every mark is in the page from the start and shown only by
 * CSS while <html data-premium="active">: the state the server validated (PremiumManager), so the
 * look follows a purchase, a restore, an expiry or a refund at once, with nothing redrawn. Free
 * accounts, an unknown state and an expired subscription never see it.
 */
export type PremiumBadgePlace = "header" | "reader" | "comic" | "audio" | "audio-player";

export function premiumBadge(place: PremiumBadgePlace): HTMLElement {
  const badge = document.createElement("span");
  badge.className = `premium-badge premium-badge--${place}`;
  badge.textContent = "PREMIUM";
  badge.setAttribute("aria-label", "Lumeo Premium");
  return badge;
}

/** What <html data-premium> says for a Premium state. */
export function premiumMark(state: Pick<PremiumState, "status">): "active" | "inactive" { return state.status === "premium" ? "active" : "inactive"; }

/** Keeps <html data-premium> in step with the account's Premium; returns the unsubscribe. */
export function bindPremiumBadge(premium: { subscribe(listener: (state: PremiumState) => void): () => void }, root: HTMLElement = document.documentElement): () => void {
  return premium.subscribe(state => { root.dataset.premium = premiumMark(state); });
}
