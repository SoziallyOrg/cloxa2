/**
 * How many ids fit in one request: they travel in the address (37 characters
 * each), and a server refuses an address of more than about 8 KB.
 */
export const IDS_PER_REQUEST = 100;

/** `ids` in groups that fit in one request each; no groups for no ids. */
export function idGroups<T>(ids: readonly T[], size = IDS_PER_REQUEST): T[][] {
  const groups: T[][] = [];
  for (let at = 0; at < ids.length; at += size) groups.push(ids.slice(at, at + size));
  return groups;
}
