/**
 * Reading on to the stop. A page or export reads the events of a period, but a
 * shift that started in it can end (long) after it: without that stop it would
 * read as still open. Pure: the caller does the reading.
 */
import { deriveShifts, effectiveEvents, type ClockEvent } from "@cloxa/domain";

/** Events read per request, and the most read per person. */
const CHUNK = 100;
const MAX = 400;

/**
 * Start of one person's shift that is still open at the end of `events`, when
 * it started before `startedBefore`; else null: nothing to read on for.
 */
export function openAtEnd(
  events: readonly ClockEvent[],
  startedBefore: number,
): number | null {
  const last = deriveShifts(effectiveEvents(events)).at(-1);
  return last?.open && last.start < startedBefore ? last.start : null;
}

/**
 * The rows after the period, up to and including the stop of the shift that
 * began at `openSince`; everything read when there is no stop (yet).
 * `fetchAfter` returns up to `size` of the person's rows after the period,
 * oldest first, skipping `offset`.
 */
export async function readToStop<Row extends { occurred_at: string }>(
  events: readonly ClockEvent[],
  openSince: number,
  toEvent: (row: Row) => ClockEvent,
  fetchAfter: (offset: number, size: number) => Promise<Row[]>,
): Promise<Row[]> {
  const later: Row[] = [];
  for (let offset = 0; offset < MAX; offset += CHUNK) {
    const page = await fetchAfter(offset, CHUNK);
    later.push(...page);
    const end = deriveShifts(effectiveEvents([...events, ...later.map(toEvent)])).find(
      (shift) => shift.start === openSince,
    )?.end;
    if (end != null) return later.filter((row) => Date.parse(row.occurred_at) <= end);
    if (page.length < CHUNK) break;
  }
  return later;
}
