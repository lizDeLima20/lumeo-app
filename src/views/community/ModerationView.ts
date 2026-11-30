import type { TranslationKey } from "../../i18n/I18nManager";
import type { CommunityWork, ModerationReport } from "../../community/CommunityTypes";
import type { LumeoCommunity } from "../../community/LumeoCommunity";
import { BaseView } from "../BaseView";
import { aiLabel, button, communityErrorText, cover, el, genreLabel, kindLabel, labelled, statusLine, tr, type CommunityNavigation } from "./CommunityDom";

/**
 * Moderation, for moderators only (the server checks it): works waiting for review - approve, or
 * reject with a reason the author will read - and the open reports - dismiss, remove the content,
 * or suspend its author. Every decision is recorded on the server.
 */
export class ModerationView extends BaseView {
  public constructor(private readonly community: LumeoCommunity, private readonly navigation: CommunityNavigation) { super(); }

  public render(): HTMLElement {
    const root = this.createElement("section", "community-view community-moderation");
    const back = button("link-button community-back", tr("community.back"), () => this.navigation.feed());
    const status = statusLine(), works = el("section", "community-moderation__works"), reports = el("section", "community-moderation__reports");
    root.append(back, el("h1", "community-view__title", tr("community.moderation")), status, works, reports);
    const load = async (): Promise<void> => {
      status.textContent = tr("community.loading");
      try {
        const queue = await this.community.api.queue();
        status.textContent = "";
        works.replaceChildren(el("h2", "community-section-title", tr("community.mod.pending", { count: queue.works.length })), ...queue.works.map(work => this.pending(work, load)));
        reports.replaceChildren(el("h2", "community-section-title", tr("community.mod.reports", { count: queue.reports.length })), ...queue.reports.map(report => this.report(report, load)));
      } catch (error) { status.textContent = communityErrorText(error); }
    };
    void load();
    return root;
  }

  private pending(work: CommunityWork, reload: () => Promise<void>): HTMLElement {
    const card = el("article", "community-mod-card");
    const info = el("div", "community-mod-card__info");
    info.append(el("strong", undefined, work.title), el("span", "community-dialog__help", `${work.authorName} · ${kindLabel(work.kind)} · ${genreLabel(work.genre)} · ${work.language}`),
      el("p", "community-mod-card__text", work.synopsis), el("span", "community-dialog__help", `${tr("community.ai.label")}: ${aiLabel(work.aiUsage)}${work.aiNotes ? ` — ${work.aiNotes}` : ""}`));
    const note = el("textarea", "input"); note.rows = 2; note.maxLength = 1000; note.placeholder = tr("community.mod.notePlaceholder");
    const line = statusLine();
    const decide = (decision: "approve" | "reject") => async (): Promise<void> => {
      if (decision === "reject" && note.value.trim().length < 3) { line.textContent = tr("community.error.noteRequired"); note.focus(); return; }
      try { await this.community.api.review(work.id, decision, note.value); await reload(); } catch (error) { line.textContent = communityErrorText(error); }
    };
    const actions = el("div", "community-dialog__actions");
    const open = button("button button--secondary", tr("community.mod.openFile"), () => { if (work.driveUrl) window.open(work.driveUrl, "_blank", "noopener,noreferrer"); });
    open.disabled = !work.driveUrl;
    actions.append(open, button("button button--danger", tr("community.mod.reject"), () => void decide("reject")()), button("button button--primary", tr("community.mod.approve"), () => void decide("approve")()));
    const auto = (work as { auto?: { verdict: "approved" | "pending" | "rejected"; risk: number; reasons: readonly { code: string; severity: string; where?: string }[] } | null }).auto;
    const review = el("div", "community-mod-card__auto");
    review.dataset.risk = auto ? auto.risk >= 70 ? "high" : auto.risk >= 30 ? "medium" : "low" : "none";
    review.append(el("strong", undefined, auto ? tr("community.mod.auto", { verdict: tr(`community.mod.verdict.${auto.verdict}` as TranslationKey), risk: auto.risk }) : tr("community.mod.autoNone")));
    if (auto?.reasons.length) { const list = el("ul"); auto.reasons.filter(reason => reason.severity !== "info").slice(0, 8).forEach(reason => list.append(el("li", undefined, `${reason.code}${reason.where ? ` · ${reason.where}` : ""}`))); review.append(list); }
    card.append(cover(work, "community-cover community-mod-card__cover"), info, review, labelled(tr("community.mod.note"), note), line, actions);
    return card;
  }

  private report(report: ModerationReport, reload: () => Promise<void>): HTMLElement {
    const card = el("article", "community-mod-card community-mod-card--report");
    const kinds: Record<ModerationReport["targetType"], TranslationKey> = { work: "community.mod.targetWork", comment: "community.mod.targetComment", author: "community.mod.targetAuthor" };
    card.append(el("strong", undefined, `${tr(kinds[report.targetType])}: ${report.summary ?? report.targetId}`),
      el("span", "community-dialog__help", `${tr(`community.report.reason.${report.reason}` as TranslationKey)} · ${tr("community.mod.reportCount", { count: report.total })}`));
    if (report.details) card.append(el("p", "community-mod-card__text", report.details));
    const note = el("input", "input"); note.maxLength = 1000; note.placeholder = tr("community.mod.notePlaceholder");
    const line = statusLine();
    const act = (action: "dismiss" | "remove" | "suspend") => async (): Promise<void> => {
      if (action !== "dismiss" && !window.confirm(tr(action === "remove" ? "community.mod.removeConfirm" : "community.mod.suspendConfirm"))) return;
      try { await this.community.api.resolve(report.id, action, note.value); await reload(); } catch (error) { line.textContent = communityErrorText(error); }
    };
    const actions = el("div", "community-dialog__actions");
    if (report.targetType === "work") actions.append(button("button button--secondary", tr("community.mod.see"), () => this.navigation.work(report.targetId)));
    actions.append(button("button button--secondary", tr("community.mod.dismiss"), () => void act("dismiss")()));
    if (report.targetType !== "author") actions.append(button("button button--danger", tr("community.mod.remove"), () => void act("remove")()));
    actions.append(button("button button--danger", tr("community.mod.suspend"), () => void act("suspend")()));
    card.append(labelled(tr("community.mod.note"), note), line, actions);
    return card;
  }
}
