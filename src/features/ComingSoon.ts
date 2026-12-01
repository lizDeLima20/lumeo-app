import { Capacitor } from "@capacitor/core";
import type { RouteName } from "../core/Router";

/**
 * New features already in the app but not released yet: the Comunidade Lumeo and the Estúdio.
 * Their entries show "Em breve" and do not open; their routes go to Início. Releasing one is
 * taking its routes out of this list (nothing else of them changes).
 */
export const COMING_SOON_ROUTES: ReadonlySet<RouteName> = new Set<RouteName>(["community", "community-work", "community-author", "my-works", "community-moderation", "studio"]);

/**
 * A test build of the Lumeo Web opens them: a Vercel preview built with VITE_LUMEO_PREVIEW_FEATURES=1,
 * or `npm run dev`. Never the production site (the variable is not set there) and never the Android
 * app, even if a build carried the variable by mistake.
 */
export function previewFeatures(env: { DEV?: boolean; VITE_LUMEO_PREVIEW_FEATURES?: string } | undefined = import.meta.env, native = Capacitor.isNativePlatform()): boolean {
  return !native && Boolean(env && (env.DEV === true || env.VITE_LUMEO_PREVIEW_FEATURES === "1"));
}

export function comingSoon(route: RouteName | undefined | null, open = previewFeatures()): boolean {
  return !open && Boolean(route) && COMING_SOON_ROUTES.has(route as RouteName);
}
