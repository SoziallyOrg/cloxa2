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

/**
 * Every row from `since` on, ordered by `column` and then `id`, both ascending.
 * Each page starts after the last row of the one before instead of at an
 * offset: the database never re-reads (and re-checks) the rows already given,
 * and a row that arrives in between cannot shift the next page.
 *
 * `fetchPage` must select `id` and `column`, and end with
 * `.gte(column, from).or(after).order(column).order("id").limit(PAGE_SIZE)`.
 */
export async function allPagesSince<
  C extends "occurred_at" | "server_at",
  T extends { id: string } & { [K in C]?: string | null },
>(
  label: string,
  column: C,
  since: string,
  fetchPage: (from: string, after: string) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  let from = since;
  let after = `${column}.gte."${since}"`;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await fetchPage(from, after);
    if (error) throw new Error(`${label}_unavailable:${error.code}`);
    rows.push(...(data ?? []));
    const last = data?.at(-1);
    if (!data || !last || data.length < PAGE_SIZE) return rows;
    const value = last[column];
    if (!value) throw new Error(`${label}_page_without_${column}`);
    // The value as the database gave it: a Date would lose the microseconds.
    from = value;
    after = `${column}.gt."${value}",id.gt."${last.id}"`;
  }
  throw new Error(`${label}_too_many_rows`);
}
