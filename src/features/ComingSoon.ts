import type { RouteName } from "../core/Router";

/**
 * New features already in the app but not released yet: the Comunidade Lumeo and the Estúdio.
 * Their entries show "Em breve" and do not open; their routes go to Início. Releasing one is
 * taking its routes out of this list (nothing else of them changes).
 */
export const COMING_SOON_ROUTES: ReadonlySet<RouteName> = new Set<RouteName>(["community", "community-work", "community-author", "my-works", "community-moderation", "studio"]);

export function comingSoon(route: RouteName | undefined | null): boolean { return Boolean(route) && COMING_SOON_ROUTES.has(route as RouteName); }
