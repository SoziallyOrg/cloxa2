/** Small questions about, and changes to, the address of the open page. */

/**
 * Whether this page is still open and filtered. Something new that a filter
 * could hide sends the person to the plain list; whoever moved on while the
 * answer was on its way must not be pulled back.
 */
export function isFilteredHere(path: string): boolean {
  return window.location.pathname === path && window.location.search !== "";
}

/**
 * Takes parameters that meant "show this once" (and the `#place`) out of the
 * address: no request, no new history entry. Coming back here later then opens
 * the page as it is, not as it was asked for that one time.
 */
export function dropFromAddress(...names: readonly string[]): void {
  const url = new URL(window.location.href);
  if (!names.some((name) => url.searchParams.has(name))) return;
  for (const name of names) url.searchParams.delete(name);
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}
