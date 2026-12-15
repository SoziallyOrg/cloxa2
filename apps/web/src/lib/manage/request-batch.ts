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
