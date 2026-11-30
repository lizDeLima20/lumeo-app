import { I18nManager } from "../../i18n/I18nManager";
import { LocaleFormatter } from "../../i18n/I18nManager";
import type { DriveConnection } from "../../drive/DriveAccounts";
import type { DriveConnectionService } from "../../drive/DriveConnectionService";
import { AuthorDrive } from "../../community/AuthorDrive";
import { button, communityErrorText, el, statusLine, tr } from "./CommunityDom";

/**
 * "Armazenamento no Google Drive" (Minhas obras): the author's connected Drive accounts - which
 * one new works go to, how much space each has, reconnect when the authorization expired,
 * disconnect, connect another. The Lumeo sign-in is never touched.
 */
export class DriveAccountsPanel {
  private readonly root = el("section", "community-drive");
  private readonly format = new LocaleFormatter();

  public constructor(private readonly connections: DriveConnectionService) {}

  public render(): HTMLElement { void this.paint(true); return this.root; }

  private size(bytes: number): string { return this.format.fileSize(bytes, I18nManager.shared.getLocale()); }

  private async paint(refresh = false): Promise<void> {
    const status = statusLine();
    let list = await this.connections.all();
    if (refresh && list.length) list = await Promise.all(list.map(item => this.connections.refresh(item)));
    const rows = list.map(item => this.row(item, status));
    const add = button(list.length ? "button button--secondary" : "button button--primary", tr(list.length ? "community.drive.connectAnother" : "community.drive.connect"), () => void (async () => {
      add.disabled = true;
      try { await this.connections.connect(); await this.paint(); } catch (error) { status.textContent = communityErrorText(AuthorDrive.failure(error)); add.disabled = false; }
    })());
    this.root.replaceChildren(el("h2", "community-section-title", tr("community.drive.title")), el("p", "community-dialog__help", tr("community.drive.help")),
      ...(rows.length ? rows : [el("p", "community-status", tr("community.drive.none"))]), add, status);
  }

  private row(item: DriveConnection, status: HTMLElement): HTMLElement {
    const row = el("article", "community-drive__account");
    const head = el("div", "community-drive__head");
    head.append(el("strong", "community-drive__email", item.email));
    if (item.isDefault) head.append(el("span", "community-chip", tr("community.drive.default")));
    row.append(head);
    if (item.quota) {
      const { limit, usage } = item.quota;
      const meter = el("div", "community-drive__meter"), fill = el("span", "community-drive__fill");
      fill.style.width = `${limit ? Math.min(100, Math.round(usage / limit * 100)) : 0}%`;
      meter.setAttribute("role", "img"); meter.append(fill);
      const text = limit ? tr("community.drive.space", { used: this.size(usage), limit: this.size(limit) }) : tr("community.drive.spaceUnlimited", { used: this.size(usage) });
      meter.setAttribute("aria-label", text);
      row.append(meter, el("span", "community-dialog__help", text));
    }
    if (item.status === "reauthorize") row.append(el("p", "community-dialog__warning", tr("community.drive.needsReconnect")));
    if (item.status === "full") row.append(el("p", "community-dialog__warning", tr("community.drive.fullNotice")));
    const actions = el("div", "community-dialog__actions");
    if (!item.isDefault) actions.append(button("button button--secondary", tr("community.drive.makeDefault"), () => void this.connections.makeDefault(item.id).then(() => this.paint())));
    if (item.status === "reauthorize") actions.append(button("button button--primary", tr("community.drive.reconnect"), () => void this.connections.refresh(item).then(() => this.paint())));
    actions.append(button("link-button", tr("community.drive.disconnect"), () => void (async () => {
      if (!window.confirm(tr("community.drive.disconnectConfirm", { email: item.email }))) return;
      try { await this.connections.disconnect(item); await this.paint(); } catch (error) { status.textContent = communityErrorText(error); }
    })()));
    row.append(actions);
    return row;
  }
}
