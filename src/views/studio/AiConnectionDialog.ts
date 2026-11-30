import type { AiAccountLogin } from "../../studio/ai/AiAccountLogin";
import type { AiConnectionService } from "../../studio/ai/AiConnectionService";
import type { AiAuthMethod, AiProviderId } from "../../studio/ai/AiTypes";
import { aiErrorText, button, el, labelled, tr } from "./StudioDom";

/**
 * "Conectar sua IA": provider (Claude or ChatGPT), the way to connect (API key, or signing in to
 * the provider's page to create one), the model and the key. The key is tested before it is
 * saved. Resolves true when something changed (connected or disconnected).
 */
export class AiConnectionDialog {
  public constructor(private readonly connections: AiConnectionService, private readonly accountLogin: AiAccountLogin) {}

  public async open(): Promise<boolean> {
    const current = await this.connections.current();
    return new Promise(resolve => {
      let changed = false, provider: AiProviderId = current?.provider ?? "anthropic", method: AiAuthMethod = "api-key";
      let running: AbortController | null = null;
      const dialog = el("dialog", "catalog-genre-dialog studio-ai-dialog");
      const panel = el("form", "catalog-genre-dialog__panel studio-ai-dialog__panel");
      panel.setAttribute("aria-labelledby", "studio-ai-dialog-title");
      const title = el("h2", "studio-ai-dialog__title", tr("studio.ai.dialogTitle")); title.id = "studio-ai-dialog-title";
      const help = el("p", "studio-ai-dialog__help", tr("studio.ai.dialogHelp"));

      const choices = <T extends string>(legend: string, name: string, options: readonly { value: T; label: string }[], selected: T, change: (value: T) => void): HTMLFieldSetElement => {
        const set = el("fieldset", "studio-choice"); set.append(el("legend", "studio-field__label", legend));
        options.forEach(option => {
          const label = el("label", "studio-choice__option"), input = el("input");
          input.type = "radio"; input.name = name; input.value = option.value; input.checked = option.value === selected;
          input.addEventListener("change", () => { if (input.checked) change(option.value); });
          label.append(input, el("span", undefined, option.label)); set.append(label);
        });
        return set;
      };

      const model = el("input", "input studio-ai-dialog__model"); model.autocomplete = "off"; model.spellcheck = false;
      const models = el("datalist"); models.id = "studio-ai-models"; model.setAttribute("list", models.id);
      const key = el("input", "input studio-ai-dialog__key"); key.type = "password"; key.autocomplete = "off"; key.spellcheck = false;
      const accountBox = el("div", "studio-ai-dialog__account");
      accountBox.append(el("p", "studio-ai-dialog__help", tr("studio.ai.accountHelp")),
        button("button button--secondary", tr("studio.ai.openKeyPage"), () => void this.accountLogin.signIn(this.connections.describe(provider))));
      const status = el("p", "studio-ai-dialog__status"); status.setAttribute("role", "status");

      // The model already saved for this provider, else its default.
      const resetModel = (): void => { model.value = current?.provider === provider ? current.model : this.connections.describe(provider).defaultModel; };
      const paint = (): void => {
        const description = this.connections.describe(provider);
        models.replaceChildren(...description.models.map(name => { const option = el("option"); option.value = name; return option; }));
        model.placeholder = description.defaultModel;
        key.placeholder = `${description.keyPrefix}…`;
        accountBox.hidden = method !== "account";
      };

      const providerChoice = choices(tr("studio.ai.provider"), "studio-ai-provider", this.connections.catalog.all.map(entry => ({ value: entry.id, label: entry.label })), provider,
        value => { provider = value; resetModel(); status.textContent = ""; paint(); });
      const methodChoice = choices<AiAuthMethod>(tr("studio.ai.method"), "studio-ai-method",
        [{ value: "api-key", label: tr("studio.ai.method.apiKey") }, { value: "account", label: tr("studio.ai.method.account") }], method,
        value => { method = value; paint(); });

      const save = el("button", "button button--primary", tr("studio.ai.save")); save.type = "submit";
      const close = button("button button--secondary", tr("studio.ai.close"), () => dialog.close());
      const actions = el("div", "studio-ai-dialog__actions");
      if (current) {
        actions.append(button("button button--danger", tr("studio.ai.disconnect"), () => void (async () => {
          await this.connections.disconnect(); changed = true; dialog.close();
        })()));
      }
      actions.append(close, save);

      panel.addEventListener("submit", event => void (async () => {
        event.preventDefault();
        running?.abort(); running = new AbortController();
        save.disabled = true; status.textContent = tr("studio.ai.testing");
        try {
          const connection = await this.connections.connectWithKey(provider, key.value, model.value, running.signal);
          changed = true; key.value = "";
          status.textContent = tr("studio.ai.success", { provider: this.connections.describe(connection.provider).label });
          window.setTimeout(() => dialog.close(), 700);
        } catch (error) { status.textContent = aiErrorText(error); }
        finally { save.disabled = false; }
      })());

      panel.append(title, help, providerChoice, methodChoice, accountBox, labelled(tr("studio.ai.model"), model), models,
        labelled(tr("studio.ai.apiKey"), key), el("p", "studio-ai-dialog__privacy", tr("studio.ai.privacy")), status, actions);
      dialog.append(panel);
      dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
      dialog.addEventListener("close", () => { running?.abort(); dialog.remove(); resolve(changed); }, { once: true });
      resetModel(); paint();
      document.body.append(dialog); dialog.showModal();
      key.focus({ preventScroll: true });
    });
  }
}
