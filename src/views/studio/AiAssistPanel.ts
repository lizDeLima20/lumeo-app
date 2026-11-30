import type { TranslationKey } from "../../i18n/I18nManager";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { AiConnectionDialog } from "./AiConnectionDialog";
import { aiErrorText, button, el, labelled, tr } from "./StudioDom";

/** What an action brings back: text to read and, optionally, a way to put it into the work. */
export interface AiSuggestion { readonly preview: string; readonly accept?: { readonly label: TranslationKey; run(): void } }

export interface AiAssistAction {
  readonly label: TranslationKey;
  run(idea: string, signal: AbortSignal): Promise<AiSuggestion>;
}

/**
 * The AI box under an editor: the connection (or a button to make one), an optional idea, the
 * editor's actions and, after one runs, the suggestion with Inserir/Aplicar and Descartar.
 * Nothing the AI writes reaches the project until the person accepts it.
 */
export class AiAssistPanel {
  private readonly root = el("section", "studio-assist");
  private running: AbortController | null = null;

  public constructor(private readonly studio: LumeoStudio, private readonly actions: readonly AiAssistAction[]) {}

  public render(): HTMLElement { void this.paint(); return this.root; }

  public destroy(): void { this.running?.abort(); this.running = null; }

  private async paint(): Promise<void> {
    const connection = await this.studio.connections.current();
    const head = el("header", "studio-assist__head");
    head.append(el("h2", "studio-assist__title", tr("studio.ai.title")));
    const connect = button("studio-assist__connection", connection ? tr("studio.ai.connected", { provider: this.studio.connections.describe(connection.provider).label }) : tr("studio.ai.connect"),
      () => void new AiConnectionDialog(this.studio.connections, this.studio.accountLogin).open().then(changed => { if (changed) void this.paint(); }));
    connect.classList.toggle("is-connected", Boolean(connection));
    head.append(connect);
    if (!connection) { this.root.replaceChildren(head, el("p", "studio-assist__note", tr("studio.ai.notConnected"))); return; }

    const idea = el("textarea", "input studio-assist__idea"); idea.rows = 2; idea.placeholder = tr("studio.ai.ideaPlaceholder");
    const status = el("p", "studio-assist__status"); status.setAttribute("role", "status");
    const result = el("div", "studio-assist__result"); result.hidden = true;
    const buttons = el("div", "studio-assist__actions");
    const all: HTMLButtonElement[] = [];
    const cancel = button("button button--secondary studio-assist__cancel", tr("studio.ai.cancel"), () => this.running?.abort()); cancel.hidden = true;

    const run = (action: AiAssistAction): void => void (async () => {
      this.running?.abort(); const controller = new AbortController(); this.running = controller;
      all.forEach(item => { item.disabled = true; }); cancel.hidden = false; result.hidden = true;
      status.textContent = tr("studio.ai.working");
      try {
        const suggestion = await action.run(idea.value, controller.signal);
        status.textContent = "";
        this.show(result, suggestion);
      } catch (error) {
        status.textContent = controller.signal.aborted ? "" : aiErrorText(error);
      } finally {
        if (this.running === controller) this.running = null;
        all.forEach(item => { item.disabled = false; }); cancel.hidden = true;
      }
    })();

    this.actions.forEach(action => { const item = button("button button--primary", tr(action.label), () => run(action)); all.push(item); buttons.append(item); });
    buttons.append(cancel);
    this.root.replaceChildren(head, labelled(tr("studio.ai.idea"), idea), buttons, status, result);
  }

  private show(result: HTMLElement, suggestion: AiSuggestion): void {
    const text = el("p", "studio-assist__preview", suggestion.preview);
    const actions = el("div", "studio-assist__actions");
    if (suggestion.accept) {
      const accept = suggestion.accept;
      actions.append(button("button button--primary", tr(accept.label), () => { accept.run(); result.hidden = true; result.replaceChildren(); }));
    }
    actions.append(button("button button--secondary", tr("studio.ai.discard"), () => { result.hidden = true; result.replaceChildren(); }));
    result.replaceChildren(text, actions); result.hidden = false;
  }
}
