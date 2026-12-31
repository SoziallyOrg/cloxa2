/**
 * URL state of a list (filters, sort, "meer tonen"). Pure.
 *
 * Privacy invariant: only STRUCTURED values live in the URL: an id, a date, or
 * one of a fixed set of words. There is deliberately no free-text field kind:
 * names, e-mails, codes and reasons never end up in the address bar, the
 * history or the logs. Search text stays in client state.
 *
 * Lenient by field: an invalid value for one key is dropped (falls back to its
 * default), it never fails the page. Keys that are not in the spec are ignored.
 */

export type ListField =
  /** One of a fixed list of words. `fallback` is the default: it is never written to the URL. */
  | {
      readonly kind: "enum";
      readonly values: readonly string[];
      readonly fallback?: string;
    }
  /** An opaque uuid (site, person). Never a name. */
  | { readonly kind: "id" }
  /** `YYYY-MM-DD`. */
  | { readonly kind: "date" }
  /** "Meer tonen": how many pages of results are shown (1..max). */
  | { readonly kind: "count"; readonly max: number };

export type ListSpec = Readonly<Record<string, ListField>>;
export type ListValues = Readonly<Record<string, string | null>>;

// Two plain checks instead of zod: every list runs this in the browser too.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  // 13-45 is no date at all, and 02-30 may roll over into March.
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
}

type RawParams = Record<string, string | readonly string[] | undefined>;

function first(value: string | readonly string[] | undefined): string | undefined {
  return Array.isArray(value)
    ? (value[0] as string | undefined)
    : (value as string | undefined);
}

function parseField(field: ListField, raw: string | undefined): string | null {
  const fallback = field.kind === "enum" ? (field.fallback ?? null) : null;
  if (raw === undefined) return fallback;
  switch (field.kind) {
    case "enum":
      return field.values.includes(raw) ? raw : fallback;
    case "id":
      return ID.test(raw.trim()) ? raw.trim().toLowerCase() : null;
    case "date":
      return isDay(raw) ? raw : null;
    case "count": {
      if (!/^\d{1,3}$/.test(raw)) return null;
      const count = Number(raw);
      return count >= 2 && count <= field.max ? String(count) : null;
    }
  }
}

/** Reads Next.js's `searchParams`. A reversed `from`/`to` is swapped, not rejected. */
export function parseListParams(spec: ListSpec, params: RawParams): ListValues {
  const values: Record<string, string | null> = {};
  for (const [key, field] of Object.entries(spec)) {
    values[key] = parseField(field, first(params[key]));
  }
  const from = values.from;
  const to = values.to;
  if (from && to && from > to) {
    values.from = to;
    values.to = from;
  }
  return values;
}

/** Whether `value` is the same as the field's default (and so stays out of the URL). */
function isDefault(field: ListField, value: string | null): boolean {
  if (value === null || value === "") return true;
  return field.kind === "enum" && field.fallback === value;
}

/**
 * `values` with `patch` applied: what the list shows right after a choice,
 * before the server has answered. A patch that changes anything but the paging
 * resets the paging, so a new filter never lands on page 3 of something else.
 */
export function patchValues(
  spec: ListSpec,
  values: ListValues,
  patch: Readonly<Record<string, string | null>>,
): ListValues {
  const resetsPaging = Object.keys(patch).some((key) => spec[key]?.kind !== "count");
  const next: Record<string, string | null> = {};
  for (const [key, field] of Object.entries(spec)) {
    const value =
      resetsPaging && field.kind === "count"
        ? null
        : key in patch
          ? (patch[key] ?? null)
          : (values[key] ?? null);
    // Re-validate: the patch comes from the browser.
    next[key] = parseField(field, value ?? undefined);
  }
  return next;
}

/** The URL for `values` with `patch` applied. Default values are left out. */
export function listHref(
  basePath: string,
  spec: ListSpec,
  values: ListValues,
  patch: Readonly<Record<string, string | null>> = {},
  keep: Readonly<Record<string, string>> = {},
): string {
  const query = new URLSearchParams(keep);
  const next = patchValues(spec, values, patch);
  for (const [key, field] of Object.entries(spec)) {
    const value = next[key] ?? null;
    if (value !== null && !isDefault(field, value)) query.set(key, value);
  }
  const text = query.toString();
  return text ? `${basePath}?${text}` : basePath;
}

/** How many of `keys` hold a value that is not their default. */
export function activeCount(
  spec: ListSpec,
  values: ListValues,
  keys: readonly string[],
): number {
  return keys.filter((key) => {
    const field = spec[key];
    return field !== undefined && !isDefault(field, values[key] ?? null);
  }).length;
}

/** How many rows to read for "meer tonen": `step` per page, one more to know whether there is a next page. */
export function pageLimit(count: string | null | undefined, step: number): number {
  return step * (count === null ? 1 : Number(count)) + 1;
}

/** The next "meer tonen" value, or null at the ceiling. */
export function nextCount(
  count: string | null | undefined,
  max: number,
): string | null {
  const next = (count === null ? 1 : Number(count)) + 1;
  return next <= max ? String(next) : null;
}
