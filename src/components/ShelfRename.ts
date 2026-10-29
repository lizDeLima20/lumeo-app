import type { Genre } from "../models/Genre";
import { I18nManager, type TranslationKey } from "../i18n/I18nManager";

const tr = (key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string => I18nManager.shared.t(key, parameters);

/** How long the shelf's name is held down before the rename dialog opens. */
export const SHELF_RENAME_HOLD_MS = 600;

/** Renames a shelf; rejects with a message to show (an empty or already used name). */
export type ShelfRename = (genreId: string, name: string) => Promise<void>;

/**
 * Holding a shelf's name down (or a right click) opens its rename dialog. The tap that ends the
 * hold does not also open the shelf; a short tap still does, as before.
 */
export function bindShelfRename(heading: HTMLElement, genre: Genre, rename: ShelfRename | undefined): void {
  if (!rename) return;
  let timer = 0, startX = 0, startY = 0, held = false;
  const cancel = (): void => { window.clearTimeout(timer); timer = 0; };
  const open = (): void => { held = true; cancel(); void openShelfRenameDialog(genre, rename); };
  heading.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    held = false; startX = event.clientX; startY = event.clientY; cancel();
    timer = window.setTimeout(open, SHELF_RENAME_HOLD_MS);
  }, { passive: true });
  heading.addEventListener("pointermove", event => { if (timer && Math.hypot(event.clientX - startX, event.clientY - startY) > 10) cancel(); }, { passive: true });
  heading.addEventListener("pointerup", cancel, { passive: true });
  heading.addEventListener("pointercancel", cancel, { passive: true });
  heading.addEventListener("contextmenu", event => { event.preventDefault(); open(); });
  heading.addEventListener("click", event => { if (!held) return; held = false; event.preventDefault(); event.stopImmediatePropagation(); }, true);
}

/** The rename dialog: the current name selected, Enter saves, Escape or a tap outside cancels. */
export function openShelfRenameDialog(genre: Genre, rename: ShelfRename): Promise<boolean> {
  return new Promise(resolve => {
    const overlay = document.createElement("div"); overlay.className = "catalog-genre-dialog shelf-rename-dialog";
    const panel = document.createElement("form"); panel.className = "catalog-genre-dialog__panel"; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true");
    const heading = document.createElement("h2"); heading.id = `shelf-rename-${genre.id}`; heading.textContent = tr("shelf.renameTitle"); panel.setAttribute("aria-labelledby", heading.id);
    const label = document.createElement("label"); label.className = "field";
    const caption = document.createElement("span"); caption.className = "field__label"; caption.textContent = tr("shelf.renameLabel");
    const input = document.createElement("input"); input.className = "input"; input.value = genre.name; input.maxLength = 80; input.required = true; input.autocomplete = "off";
    label.append(caption, input);
    const help = document.createElement("p"); help.className = "field-help"; help.textContent = genre.driveFolderId ? tr("shelf.renameDriveHelp") : "";
    help.hidden = !genre.driveFolderId;
    const error = document.createElement("p"); error.className = "form-error"; error.setAttribute("role", "alert");
    const actions = document.createElement("div"); actions.className = "catalog-genre-dialog__actions";
    const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "button button--secondary"; cancel.textContent = tr("shelf.renameCancel");
    const save = document.createElement("button"); save.type = "submit"; save.className = "button button--primary"; save.textContent = tr("shelf.renameSave");
    actions.append(cancel, save); panel.append(heading, label, help, error, actions); overlay.append(panel);
    const previous = document.activeElement as HTMLElement | null;
    const close = (renamed: boolean): void => { overlay.remove(); document.removeEventListener("keydown", onKey); previous?.focus?.({ preventScroll: true }); resolve(renamed); };
    const onKey = (event: KeyboardEvent): void => { if (event.key === "Escape") close(false); };
    document.addEventListener("keydown", onKey);
    cancel.addEventListener("click", () => close(false));
    overlay.addEventListener("click", event => { if (event.target === overlay) close(false); });
    panel.addEventListener("submit", event => {
      event.preventDefault();
      const name = input.value.replace(/\s+/g, " ").trim();
      if (!name) { error.textContent = tr("shelf.renameEmpty"); input.focus(); return; }
      if (name === genre.name) { close(false); return; }
      save.disabled = true;
      rename(genre.id, name).then(() => close(true), (failure: unknown) => { save.disabled = false; error.textContent = failure instanceof Error && failure.message ? failure.message : tr("shelf.renameFailed"); input.focus(); });
    });
    document.body.append(overlay); input.focus(); input.select();
  });
}
