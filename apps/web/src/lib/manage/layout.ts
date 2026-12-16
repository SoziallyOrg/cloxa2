/**
 * Which /manage pages use the full-width main column (docs/design.md,
 * "Layout"): the ones built for width, such as the timeline and the tables.
 * Forms, settings and the schedule editor keep the readable 720px column.
 */
const WIDE_PREFIXES = [
  "/manage/week",
  "/manage/team",
  "/manage/vragen",
  "/manage/meer/exports",
  "/manage/meer/kiosks",
  "/manage/meer/audit",
] as const;

export function isWideManagePage(pathname: string): boolean {
  if (pathname === "/manage") return true;
  if (WIDE_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return true;
  // An employee's page is wide; the schedule editor under it is a form.
  return /^\/manage\/medewerker\/[^/]+\/?$/.test(pathname);
}

/**
 * Pages whose docked detail column (`SidePanel`) always has content: Vandaag.
 * The frame reserves the 330px column from the first render there, so the
 * page never changes width after hydration. Team, Vragen and Uren show the
 * column only once something is chosen (`SidePanel` `empty`).
 */
const SIDE_PANEL_PATHS = ["/manage"] as const;

export function usesSidePanel(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return SIDE_PANEL_PATHS.some((candidate) => candidate === path);
}
