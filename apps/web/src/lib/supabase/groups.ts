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

/** `Array.map` with at most `limit` calls in flight; results keep the input order. */
export async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => PromiseLike<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
