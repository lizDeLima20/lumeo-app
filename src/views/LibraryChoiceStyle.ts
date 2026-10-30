import type { SupportedLocale } from "../i18n/I18nManager";

/**
 * How the library choice (books / comics) is presented per interface language:
 * - "default": the approved shelf art, unchanged (pt-BR and pt-PT, whose labels are its own);
 * - "art": the two English neon artworks, each one a button of its own;
 * - "native": native Spanish buttons, no artwork.
 */
export type LibraryChoiceStyle = "default" | "art" | "native";

export function libraryChoiceStyle(locale: SupportedLocale): LibraryChoiceStyle {
  return locale === "en-US" ? "art" : locale === "es" ? "native" : "default";
}

/** English artworks (transparent PNG in public/choice). Width and height keep the aspect ratio before load. */
export const LIBRARY_CHOICE_ART = {
  book: { src: "/choice/lumeo-ebooks-en.png", width: 808, height: 784 },
  comic: { src: "/choice/lumeo-comics-en.png", width: 845, height: 805 },
} as const;
