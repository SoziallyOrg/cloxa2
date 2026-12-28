/**
 * Pure grouping for `loadRequests`: the queries are batched (one for all
 * targets, one events window per employee and stretch of days) and these helpers hand each
 * request its own slice again, so results match one query per request.
 */
export const DAY_MS = 24 * 3600 * 1000;

export interface BatchRequest {
  readonly id: string;
  readonly employeeId: string;
  readonly anchorMs: number;
}

export interface WindowEvent {
  readonly employee_id: string;
  readonly occurred_at: string;
}

/** The earliest target event's time, or null when none of the targets is known. */
export function earliestTargetMs(
  targetIds: readonly string[],
  occurredAtById: ReadonlyMap<string, string>,
): number | null {
  let earliest: number | null = null;
  for (const id of targetIds) {
    const iso = occurredAtById.get(id);
    if (iso === undefined) continue;
    const ms = Date.parse(iso);
    if (earliest === null || ms < earliest) earliest = ms;
  }
  return earliest;
}

/**
 * The moment a request is about, or null when nothing in it is known. A changed
 * time counts as well as the old one: a stop forgotten on Friday and given on
 * Monday is about Friday, where the rest of the shift is.
 */
export function requestAnchorMs(
  request: {
    readonly kind: string;
    readonly target_event_ids: readonly string[];
    readonly proposed: unknown;
  },
  occurredAtById: ReadonlyMap<string, string>,
): number | null {
  const { events = [] } = (request.proposed ?? {}) as {
    events?: readonly { occurred_at?: string }[];
  };
  const proposed = events.flatMap((event) =>
    event.occurred_at ? [Date.parse(event.occurred_at)] : [],
  );
  if (request.kind === "add") return proposed[0] ?? null;
  const target = earliestTargetMs(request.target_event_ids, occurredAtById);
  if (target === null || request.kind !== "adjust") return target;
  return Math.min(target, ...proposed);
}

export interface WindowSpan {
  readonly employeeId: string;
  readonly fromMs: number;
  readonly toMs: number;
}

/**
 * Per employee, the spans that cover every request's ±1 day window. Windows
 * that overlap or touch share one span; requests far apart get separate ones,
 * so the events between them are never read.
 */
export function windowSpans(requests: readonly BatchRequest[]): WindowSpan[] {
  const byEmployee = new Map<string, { fromMs: number; toMs: number }[]>();
  for (const request of requests) {
    const list = byEmployee.get(request.employeeId) ?? [];
    list.push({ fromMs: request.anchorMs - DAY_MS, toMs: request.anchorMs + DAY_MS });
    byEmployee.set(request.employeeId, list);
  }
  const spans: WindowSpan[] = [];
  for (const [employeeId, windows] of byEmployee) {
    windows.sort((a, b) => a.fromMs - b.fromMs);
    let current = windows[0]!;
    for (const window of windows.slice(1)) {
      if (window.fromMs <= current.toMs) {
        current = { fromMs: current.fromMs, toMs: Math.max(current.toMs, window.toMs) };
      } else {
        spans.push({ employeeId, ...current });
        current = window;
      }
    }
    spans.push({ employeeId, ...current });
  }
  return spans;
}

export interface CorrectedEvent {
  readonly id: string;
  readonly supersedes_event_id: string | null;
  readonly correction_id: string | null;
}

/**
 * The rows as they stood before a decided request: without what its approval
 * wrote, and without anything that replaced its targets since (or replaced
 * that again). Its targets then count as registrations once more, so "was"
 * still has them.
 */
export function rowsBeforeCorrection<T extends CorrectedEvent>(
  rows: readonly T[],
  request: { readonly id: string; readonly targetEventIds: readonly string[] },
): T[] {
  const targets = new Set(request.targetEventIds);
  const later = new Set<string>();
  let size = -1;
  // Again until nothing new turns up: the rows are in no useful order.
  while (later.size > size) {
    size = later.size;
    for (const row of rows) {
      const replaced = row.supersedes_event_id;
      if (
        row.correction_id === request.id ||
        (replaced !== null && (targets.has(replaced) || later.has(replaced)))
      ) {
        later.add(row.id);
      }
    }
  }
  return rows.filter((row) => !later.has(row.id));
}

/** The events of one request's own window (inclusive on both ends), in input order. */
export function eventsInWindow<T extends WindowEvent>(
  events: readonly T[],
  request: Pick<BatchRequest, "employeeId" | "anchorMs">,
): T[] {
  const from = request.anchorMs - DAY_MS;
  const to = request.anchorMs + DAY_MS;
  return events.filter((event) => {
    if (event.employee_id !== request.employeeId) return false;
    const at = Date.parse(event.occurred_at);
    return at >= from && at <= to;
  });
}
