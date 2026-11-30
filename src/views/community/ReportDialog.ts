import type { TranslationKey } from "../../i18n/I18nManager";
import type { CommunityApi } from "../../community/CommunityApi";
import { REPORT_REASONS, type ReportReason } from "../../community/CommunityTypes";
import { button, communityErrorText, el, labelled, openDialog, tr } from "./CommunityDom";

/** "Denunciar": a work, a comment or an author, with a reason. A moderator reviews it; nothing is removed by itself. */
export function openReportDialog(api: CommunityApi, targetType: "work" | "comment" | "author", targetId: string): Promise<void> {
  return openDialog(tr("community.report.title"), (panel, close) => {
    let reason: ReportReason | null = null;
    const choices = el("fieldset", "studio-choice"); choices.append(el("legend", "studio-field__label", tr("community.report.reason")));
    REPORT_REASONS.forEach(value => {
      const label = el("label", "studio-choice__option"), input = el("input"); input.type = "radio"; input.name = "community-report-reason"; input.value = value;
      input.addEventListener("change", () => { reason = value; send.disabled = false; });
      label.append(input, el("span", undefined, tr(`community.report.reason.${value}` as TranslationKey))); choices.append(label);
    });
    const details = el("textarea", "input"); details.rows = 3; details.maxLength = 1000;
    const status = el("p", "community-status"); status.setAttribute("role", "status");
    const send = button("button button--primary", tr("community.report.send"), () => void (async () => {
      if (!reason) return;
      send.disabled = true;
      try { await api.report(targetType, targetId, reason, details.value); status.textContent = tr("community.report.sent"); window.setTimeout(close, 900); }
      catch (error) { status.textContent = communityErrorText(error); send.disabled = false; }
    })());
    send.disabled = true;
    const actions = el("div", "community-dialog__actions"); actions.append(button("button button--secondary", tr("community.cancel"), close), send);
    panel.append(el("p", "community-dialog__help", tr("community.report.help")), choices, labelled(tr("community.report.details"), details), status, actions);
  });
}
