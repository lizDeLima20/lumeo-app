import type { CommunityComment, CommunityWork } from "../../community/CommunityTypes";
import type { LumeoCommunity } from "../../community/LumeoCommunity";
import { reviewNoteText } from "./CommunityDom";
import { BaseView } from "../BaseView";
import {
  aiLabel, avatar, button, communityErrorText, cover, el, genreLabel, kindLabel, labelled, relativeDate, statusChip, statusLine, tr, type CommunityNavigation,
} from "./CommunityDom";
import { openReportDialog } from "./ReportDialog";

/**
 * A work's page: cover, synopsis, genre, how it was made (with or without AI, as the author
 * declared), the author, "Ler no Google Drive" (the author's own file), like, share with Lumeo's
 * official link, report, and the comments with replies and suggestions of improvement.
 */
export class CommunityWorkView extends BaseView {
  public constructor(private readonly community: LumeoCommunity, private readonly id: string, private readonly navigation: CommunityNavigation) { super(); }

  public render(): HTMLElement {
    const root = this.createElement("section", "community-view community-work");
    const back = button("link-button community-back", tr("community.back"), () => this.navigation.feed());
    const status = statusLine(); status.textContent = tr("community.loading");
    root.append(back, status);
    void this.community.api.work(this.id).then(work => { status.textContent = ""; root.append(...this.page(work)); },
      error => { status.textContent = communityErrorText(error); });
    return root;
  }

  private page(work: CommunityWork): HTMLElement[] {
    const head = el("div", "community-work__head");
    const info = el("div", "community-work__info");
    const author = button("community-author-link", "", () => this.navigation.author(work.authorUid));
    author.append(avatar(work.authorName, work.authorPhoto), el("span", undefined, work.authorName));
    info.append(el("h1", "community-work__title", work.title), author,
      el("p", "community-work__meta", [kindLabel(work.kind), work.genre ? genreLabel(work.genre) : "", relativeDate(work.publishedAt)].filter(Boolean).join(" · ")));
    const ai = el("p", "community-work__ai", `${tr("community.ai.label")}: ${aiLabel(work.aiUsage)}${work.aiNotes ? ` — ${work.aiNotes}` : ""}`);
    info.append(ai);
    if (work.mine) {
      const mine = el("div", "community-work__mine"); mine.append(statusChip(work.status));
      if (work.reviewNote) mine.append(el("p", "community-work__note", tr("community.reviewNote", { note: reviewNoteText(work.reviewNote) })));
      info.append(mine);
    }
    head.append(cover(work, "community-cover community-work__cover"), info);

    const actions = el("div", "community-work__actions");
    // "Ler": the server first checks the file is still the one approved (a changed file goes back to review).
    const read = button("button button--primary", tr("community.read"), () => void this.community.api.open(work.id)
      .then(url => { window.open(url, "_blank", "noopener,noreferrer"); }, error => { note.textContent = communityErrorText(error); }));
    read.disabled = !work.driveUrl;
    let liked = work.liked, likes = work.likes;
    const like = button("button button--secondary community-like", "", () => void (async () => {
      like.disabled = true;
      try { const answer = await this.community.api.like(work.id, !liked); liked = answer.liked; likes = answer.likes; paintLike(); }
      catch (error) { note.textContent = communityErrorText(error); }
      finally { like.disabled = false; }
    })());
    const paintLike = (): void => { like.textContent = `${liked ? "♥" : "♡"} ${likes}`; like.setAttribute("aria-pressed", String(liked)); like.setAttribute("aria-label", tr(liked ? "community.unlike" : "community.like")); };
    paintLike();
    const share = button("button button--secondary", tr("community.share"), () => void this.community.share(work));
    actions.append(read, like, share);
    if (!work.mine) actions.append(button("link-button community-report", tr("community.report"), () => void openReportDialog(this.community.api, "work", work.id)));
    const note = statusLine();
    if (work.mine) actions.append(button("link-button", tr("community.manage"), () => this.navigation.myWorks()));

    const synopsis = el("section", "community-work__synopsis");
    synopsis.append(el("h2", "community-section-title", tr("community.synopsis")), el("p", undefined, work.synopsis));
    const comments = el("section", "community-comments");
    if (work.status === "published") void this.paintComments(comments, work);
    return [head, actions, note, synopsis, comments];
  }

  private async paintComments(box: HTMLElement, work: CommunityWork): Promise<void> {
    const title = el("h2", "community-section-title", tr("community.comments.title", { count: work.comments }));
    const list = el("div", "community-comments__list"), status = statusLine();
    let replyTo: CommunityComment | null = null;
    const form = el("form", "community-comment-form");
    const replying = el("p", "community-comment-form__replying"); replying.hidden = true;
    const text = el("textarea", "input"); text.rows = 3; text.maxLength = 1000; text.placeholder = tr("community.comments.placeholder");
    const suggestion = el("input"); suggestion.type = "checkbox";
    const kind = el("label", "studio-check"); kind.append(suggestion, el("span", undefined, tr("community.comments.asSuggestion")));
    const send = el("button", "button button--primary", tr("community.comments.send")); send.type = "submit";
    const cancelReply = button("link-button", tr("community.cancel"), () => { replyTo = null; replying.hidden = true; cancelReply.hidden = true; });
    cancelReply.hidden = true;
    const row = el("div", "community-dialog__actions"); row.append(kind, cancelReply, send);
    form.append(replying, labelled(tr("community.comments.yours"), text), row);

    const load = async (): Promise<void> => {
      try {
        const all = await this.community.api.comments(work.id);
        title.textContent = tr("community.comments.title", { count: all.length });
        const roots = all.filter(item => !item.parentId || !all.some(other => other.id === item.parentId));
        list.replaceChildren(...roots.map(item => this.comment(item, all, work, reply => { replyTo = reply; replying.textContent = tr("community.comments.replyingTo", { name: reply.authorName ?? "" }); replying.hidden = false; cancelReply.hidden = false; text.focus(); }, load)));
        status.textContent = all.length === 0 ? tr("community.comments.empty") : "";
      } catch (error) { status.textContent = communityErrorText(error); }
    };
    form.addEventListener("submit", event => void (async () => {
      event.preventDefault();
      if (!text.value.trim()) return;
      send.disabled = true;
      try {
        await this.community.api.comment(work.id, text.value, suggestion.checked ? "suggestion" : "comment", replyTo?.id);
        text.value = ""; suggestion.checked = false; replyTo = null; replying.hidden = true; cancelReply.hidden = true; await load();
      } catch (error) { status.textContent = communityErrorText(error); }
      finally { send.disabled = false; }
    })());
    box.replaceChildren(title, form, status, list);
    await load();
  }

  private comment(item: CommunityComment, all: readonly CommunityComment[], work: CommunityWork, reply: (item: CommunityComment) => void, reload: () => Promise<void>): HTMLElement {
    const box = el("article", "community-comment"); if (item.kind === "suggestion") box.classList.add("is-suggestion");
    const head = el("header", "community-comment__head");
    const who = button("community-author-link", "", () => this.navigation.author(item.authorUid));
    who.append(avatar(item.authorName, item.authorPhoto, "community-avatar community-avatar--small"), el("span", undefined, item.authorName ?? tr("community.comments.reader")));
    head.append(who, el("span", "community-comment__date", relativeDate(item.createdAt)));
    if (item.kind === "suggestion") head.append(el("span", "community-chip", tr("community.comments.suggestion")));
    const actions = el("div", "community-comment__actions");
    actions.append(button("link-button", tr("community.comments.reply"), () => reply(item)));
    if (item.mine || work.mine) actions.append(button("link-button", tr("community.comments.delete"), () => void (async () => {
      if (!window.confirm(tr("community.comments.deleteConfirm"))) return;
      await this.community.api.deleteComment(item.id).catch(() => undefined); await reload();
    })()));
    if (!item.mine) actions.append(button("link-button", tr("community.report"), () => void openReportDialog(this.community.api, "comment", item.id)));
    box.append(head, el("p", "community-comment__body", item.body), actions);
    const replies = all.filter(other => other.parentId === item.id);
    if (replies.length) { const nested = el("div", "community-comment__replies"); nested.append(...replies.map(child => this.comment(child, all, work, reply, reload))); box.append(nested); }
    return box;
  }
}
