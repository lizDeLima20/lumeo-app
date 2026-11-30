import { I18nManager, type TranslationKey } from "../../i18n/I18nManager";
import { StudioImageImportError, STUDIO_IMAGE_TYPES } from "../../studio/media/StudioImageImporter";
import type { StudioImageRepository } from "../../studio/media/StudioImageStore";

/** The Studio screens' small helpers: elements, translated text, images and their messages. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

export function tr(key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string {
  return I18nManager.shared.t(key, parameters);
}

export function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const value = el("button", className, text);
  value.type = "button";
  value.addEventListener("click", onClick);
  return value;
}

/** A label wrapping its control, so the whole label is a touch target. */
export function labelled(text: string, control: HTMLElement, className = "studio-field"): HTMLLabelElement {
  const label = el("label", className);
  label.append(el("span", "studio-field__label", text), control);
  return label;
}

/** The device's own picker (gallery, files): JPEG, PNG or WebP; an empty list when nothing was chosen. */
export function pickImages(multiple: boolean): Promise<File[]> {
  return new Promise(resolve => {
    const input = el("input"); input.type = "file"; input.accept = STUDIO_IMAGE_TYPES.join(","); input.multiple = multiple;
    input.addEventListener("change", () => resolve([...(input.files ?? [])]), { once: true });
    input.addEventListener("cancel", () => resolve([]), { once: true });
    input.click();
  });
}

export function imageErrorText(error: unknown): string {
  const code = error instanceof StudioImageImportError ? error.code : "IMAGE_UNREADABLE";
  return tr(code === "UNSUPPORTED_IMAGE" ? "studio.image.unsupported" : code === "IMAGE_TOO_LARGE" ? "studio.image.tooLarge" : "studio.image.unreadable");
}

/** Object URLs of the images shown on a screen, released together when the screen closes. */
export class ImageUrls {
  private readonly urls = new Map<string, string>();

  public forBytes(key: string, bytes: Uint8Array, type: string): string {
    this.release(key);
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type })); this.urls.set(key, url); return url;
  }

  /** An image of the store as an <img> source (cached per id); "" when it is gone. */
  public async forImage(store: StudioImageRepository, id: string): Promise<string> {
    const known = this.urls.get(id);
    if (known) return known;
    const image = await store.get(id);
    if (!image) return "";
    const url = URL.createObjectURL(image.blob); this.urls.set(id, url); return url;
  }

  public release(key: string): void { const url = this.urls.get(key); if (url) { URL.revokeObjectURL(url); this.urls.delete(key); } }

  public dispose(): void { this.urls.forEach(url => URL.revokeObjectURL(url)); this.urls.clear(); }
}

export function shortDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(I18nManager.shared.getLocale(), { day: "numeric", month: "short" }).format(date);
}
