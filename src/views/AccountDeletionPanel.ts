import { I18nManager } from "../i18n/I18nManager";
import { ACCOUNT_DELETION_COPY } from "../i18n/AccountDeletionCopy";
import { AccountDeletionNative, deletionFailure } from "../services/AccountDeletion";

export function accountDeletionPanel(onAccepted: (requestId: string) => Promise<void>): HTMLElement {
  const copy = ACCOUNT_DELETION_COPY[I18nManager.shared.locale];
  const panel = document.createElement("section"); panel.className = "settings-card";
  const title = document.createElement("h2"); title.textContent = copy.title;
  const help = document.createElement("p"); help.textContent = copy.help;
  const legacy = document.createElement("p"); legacy.textContent = copy.legacy;
  const form = document.createElement("form"), boxes: HTMLInputElement[] = [];
  for (const text of [copy.confirm, copy.check]) {
    const label = document.createElement("label"), box = document.createElement("input"); box.type = "checkbox"; box.required = true;
    label.append(box, document.createTextNode(` ${text}`)); label.style.display = "block"; label.style.marginBlock = "1rem"; form.append(label); boxes.push(box);
  }
  const billing = document.createElement("a"); billing.textContent = copy.billing; billing.href = "https://play.google.com/store/account/subscriptions?sku=lumeo_premium&package=com.lumeo.reader"; billing.target = "_blank"; billing.rel = "noopener noreferrer";
  const web = document.createElement("a"); web.href = `https://lumeo-livros.vercel.app/excluir-conta${{ "pt-BR": "", "pt-PT": "#pt-PT", "en-US": "#en", es: "#es" }[I18nManager.shared.locale]}`; web.textContent = "Lumeo Android — delima20k@gmail.com"; web.target = "_blank"; web.rel = "noopener noreferrer"; web.style.display = "block";
  const send = document.createElement("button"); send.type = "submit"; send.className = "button button--secondary"; send.textContent = copy.send;
  const status = document.createElement("p"); status.setAttribute("role", "status");
  form.append(send); panel.append(title, help, legacy, billing, web, form, status);
  form.addEventListener("submit", async event => {
    event.preventDefault(); if (!boxes.every(box => box.checked)) return;
    send.disabled = true;
    let accepted = false;
    try {
      const receipt = await AccountDeletionNative.requestDeletion();
      if (!receipt.requestId) throw new Error("INVALID_RECEIPT");
      accepted = true;
      status.textContent = copy.pending + receipt.requestId;
      await onAccepted(receipt.requestId);
    } catch (error) { status.textContent = accepted ? copy.cleanupFailed : copy[deletionFailure(error)]; send.disabled = false; }
  });
  return panel;
}
