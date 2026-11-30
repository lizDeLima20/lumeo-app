import type { AudiobookChapter, AudiobookCollection } from "../audiobooks/AudiobookLibrary";
import { I18nManager } from "../i18n/I18nManager";

export type AudiobookDeleteChoice = "track" | "folder" | null;
const ARM_MS = 350;

/**
 * What holding a track or a folder offers. A track from the phone can go by itself; one from Google
 * Drive cannot, since it would come back the next time the folder is read, so only its folder is offered.
 * Deleting never touches the original: the phone's file and the Drive folder stay where they are.
 */
export function openAudiobookDeleteDialog(target: { chapter?: AudiobookChapter; collection?: AudiobookCollection }): Promise<AudiobookDeleteChoice> {
  const tr = I18nManager.shared.t.bind(I18nManager.shared);
  const { chapter, collection } = target;
  const isLocal = chapter ? Boolean(chapter.localUri) : Boolean(collection?.chapters.some(value => value.localUri));
  return new Promise(resolve => {
    let choice: AudiobookDeleteChoice = null;
    // It opens under the finger that held: lifting that finger must not press what is there now.
    let readyAt = performance.now() + ARM_MS;
    const lifted = (): void => { readyAt = performance.now() + ARM_MS; };
    window.addEventListener("pointerup", lifted, true); window.addEventListener("pointercancel", lifted, true); window.addEventListener("touchend", lifted, true);
    const ready = (): boolean => performance.now() >= readyAt;
    const dialog = document.createElement("dialog"); dialog.className = "catalog-genre-dialog reward-dialog audiobook-delete";
    const panel = document.createElement("section"); panel.className = "catalog-genre-dialog__panel reward-dialog__panel";
    const heading = document.createElement("h2"); heading.className = "section-title"; heading.textContent = chapter?.title ?? collection?.title ?? "";
    const help = document.createElement("p"); help.textContent = tr(isLocal ? "audio.delete.localHelp" : chapter ? "audio.delete.driveTrackHelp" : "audio.delete.driveHelp");
    const actions = document.createElement("div"); actions.className = "reward-dialog__actions";
    const action = (label: string, value: AudiobookDeleteChoice, kind: string): void => {
      const button = document.createElement("button"); button.type = "button"; button.className = `button ${kind}`; button.textContent = label;
      button.addEventListener("click", () => { if (!ready()) return; choice = value; dialog.close(); });
      actions.append(button);
    };
    if (chapter && isLocal) action(tr("audio.delete.track"), "track", "audiobook-delete__danger");
    if (collection) action(isLocal ? I18nManager.shared.plural("audio.delete.folder", collection.chapters.length, { name: collection.title }) : tr("audio.delete.driveFolder", { name: collection.title }), "folder", "audiobook-delete__danger");
    action(tr("ui.common.cancel"), null, "button--secondary");
    panel.append(heading, help, actions); dialog.append(panel);
    dialog.addEventListener("click", event => { if (event.target === dialog && ready()) dialog.close(); });
    dialog.addEventListener("close", () => {
      window.removeEventListener("pointerup", lifted, true); window.removeEventListener("pointercancel", lifted, true); window.removeEventListener("touchend", lifted, true);
      dialog.remove(); resolve(choice);
    }, { once: true });
    document.body.append(dialog); dialog.showModal();
  });
}
