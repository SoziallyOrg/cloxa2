/**
 * Pure parsing of the audit viewer's query string into typed filters.
 * Lenient by field: an invalid value for one filter is dropped rather than
 * failing the whole page (this is a filter bar, not a form to validate).
 */
import { z } from "zod";

import type { ListSpec } from "@/lib/list/filter-state";

import { AUDIT_CATEGORIES, type AuditCategory } from "./describe";

/**
 * The same filters as a list spec, for the shared toolbar (chips, URL
 * building). The keyset `cursor` is deliberately not in it: any filter change
 * starts again from the first page.
 */
export const AUDIT_SPEC = {
  from: { kind: "date" },
  to: { kind: "date" },
  category: { kind: "enum", values: AUDIT_CATEGORIES },
  actor: { kind: "id" },
} as const satisfies ListSpec;

export const AUDIT_FILTER_KEYS = ["category", "from", "to", "actor"] as const;

export interface AuditFilters {
  readonly from: string | null;
  readonly to: string | null;
  readonly category: AuditCategory | null;
  readonly actor: string | null;
  readonly cursor: string | null;
}

const dateSchema = z.iso.date();
// An opaque user id, never a name: the filter lives in the URL and browser history.
const actorSchema = z.uuid();
const cursorSchema = z.string().trim().min(1).max(500);

function first(value: string | readonly string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0] as string | undefined;
  return value as string | undefined;
}

function parseDate(value: string | undefined): string | null {
  if (value === undefined) return null;
  const parsed = dateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function parseCategory(value: string | undefined): AuditCategory | null {
  if (value === undefined) return null;
  return (AUDIT_CATEGORIES as readonly string[]).includes(value)
    ? (value as AuditCategory)
    : null;
}

function parseActor(value: string | undefined): string | null {
  if (value === undefined) return null;
  const parsed = actorSchema.safeParse(value.trim());
  return parsed.success ? parsed.data.toLowerCase() : null;
}

function parseCursor(value: string | undefined): string | null {
  if (value === undefined) return null;
  const parsed = cursorSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Reads Next.js's `searchParams` shape. Swaps `from`/`to` when reversed
 * instead of rejecting them: exploring a log has no wrong order.
 */
export function parseAuditFilters(
  params: Record<string, string | readonly string[] | undefined>,
): AuditFilters {
  let from = parseDate(first(params.from));
  let to = parseDate(first(params.to));
  if (from !== null && to !== null && from > to) {
    [from, to] = [to, from];
  }
  return {
    from,
    to,
    category: parseCategory(first(params.category)),
    actor: parseActor(first(params.actor)),
    cursor: parseCursor(first(params.cursor)),
  };
}
