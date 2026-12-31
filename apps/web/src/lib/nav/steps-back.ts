/**
 * Whether a "Terug naar Team" link can really go back. Pure.
 *
 * Going back in the browser's history returns to the list as it was: same
 * filters, same scroll position, and no extra history entry that makes the
 * browser's own back button bounce between two pages.
 */

export interface HistoryPlace {
  /** The full address, or null when the browser does not tell. */
  readonly url: string | null;
}

function pathOf(url: string | null): string | null {
  if (url === null || !URL.canParse(url)) return null;
  return new URL(url).pathname;
}

/** Whether the entry right before this one is exactly `address`, filters included. */
export function isRightBefore(
  entries: readonly HistoryPlace[],
  currentIndex: number,
  address: string,
): boolean {
  return entries[currentIndex - 1]?.url === address;
}

/**
 * How many steps back `targetPath` is, or 0 when it is not where the person
 * came from. Entries of the current page itself are skipped (an older week of
 * the same person, a step of the wizard); any other page in between means they
 * came from elsewhere.
 */
export function stepsBack(
  entries: readonly HistoryPlace[],
  currentIndex: number,
  targetPath: string,
): number {
  const here = pathOf(entries[currentIndex]?.url ?? null);
  for (let at = currentIndex - 1; at >= 0; at -= 1) {
    const path = pathOf(entries[at]?.url ?? null);
    if (path === null) return 0;
    if (path === targetPath) return currentIndex - at;
    if (path !== here) return 0;
  }
  return 0;
}
