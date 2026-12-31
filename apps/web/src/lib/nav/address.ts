/** A small question about the address of the open page. */

/**
 * Whether this page is still open and filtered. Something new that a filter
 * could hide sends the person to the plain list; whoever moved on while the
 * answer was on its way must not be pulled back.
 */
export function isFilteredHere(path: string): boolean {
  return window.location.pathname === path && window.location.search !== "";
}
