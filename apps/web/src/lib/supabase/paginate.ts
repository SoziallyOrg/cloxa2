// PostgREST returns at most `max_rows` (1000) rows per request, without an
// error: a longer read must page, or it silently loses the rest.
export const PAGE_SIZE = 1000;
const MAX_PAGES = 200;

interface PageResult<T> {
  data: T[] | null;
  error: { code: string } | null;
}

/** Reads every page of a query. `fetchPage` must use a stable order (add `id` as a tie-break). */
export async function allPages<T>(
  label: string,
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await fetchPage(
      page * PAGE_SIZE,
      page * PAGE_SIZE + PAGE_SIZE - 1,
    );
    if (error) throw new Error(`${label}_unavailable:${error.code}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
  throw new Error(`${label}_too_many_rows`);
}
