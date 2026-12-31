const MAX_SHOWN = 99;

/** A count as a badge shows it: three digits do not fit on a navigation tile. */
export function countLabel(count: number): string {
  return count > MAX_SHOWN ? `${MAX_SHOWN}+` : String(count);
}
