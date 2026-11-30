import { I18nManager, type TranslationKey } from "../../i18n/I18nManager";
import { AiError, type AiErrorCode } from "../../studio/ai/AiTypes";

/** The Studio screens' small helpers: elements, translated text and error messages. */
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

const ERROR_KEYS: Readonly<Record<AiErrorCode, TranslationKey>> = {
  NOT_CONNECTED: "studio.ai.error.notConnected", MISSING_KEY: "studio.ai.error.missingKey", INVALID_KEY: "studio.ai.error.invalidKey",
  RATE_LIMITED: "studio.ai.error.rateLimited", NETWORK: "studio.ai.error.network", PROVIDER: "studio.ai.error.provider",
  UNSUPPORTED: "studio.ai.error.unsupported", EMPTY: "studio.ai.error.empty", CANCELLED: "studio.ai.error.provider",
};

/** What to tell the person about a failed AI request; never the key or the raw answer. */
export function aiErrorText(error: unknown): string {
  return tr(ERROR_KEYS[AiError.from(error).code]);
}

export function shortDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(I18nManager.shared.getLocale(), { day: "numeric", month: "short" }).format(date);
}
