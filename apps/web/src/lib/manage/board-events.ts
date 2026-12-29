import {
  deriveShifts,
  effectiveEvents,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
} from "@cloxa/domain";

import { openAtEnd, readToStop } from "@/lib/clock/read-to-stop";
import { idGroups, mapWithLimit } from "@/lib/supabase/groups";
import { allPagesSince, PAGE_SIZE } from "@/lib/supabase/paginate";
import { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const BOARD_EVENT_COLUMNS =
  "id, type, occurred_at, employee_id, site_id, source, supersedes_event_id, correction_id, offline";

export interface BoardEventRow {
  id: string;
  type: string;
  occurred_at: string;
  employee_id: string;
  site_id: string;
  source: string;
  supersedes_event_id: string | null;
  correction_id: string | null;
  offline: boolean | null;
}

/** Events read per request, and the most read per person, when looking for an open shift. */
const OLDER_CHUNK = 100;
const OLDER_MAX = 400;
const PARALLEL = 20;
/** Groups of people read at once; each may take several pages. */
const PARALLEL_GROUPS = 4;

/** A board row as a domain event. */
export function toEvent(row: BoardEventRow): ClockEvent {
  return {
    id: row.id,
    type: row.type as ClockEventType,
    occurredAt: Date.parse(row.occurred_at),
    employeeId: row.employee_id,
    siteId: row.site_id,
    source: row.source as ClockEventSource,
    ...(row.supersedes_event_id ? { supersedesEventId: row.supersedes_event_id } : {}),
    ...(row.correction_id ? { correctionId: row.correction_id } : {}),
    ...(row.offline ? { offline: true } : {}),
  };
}

/**
 * From one person's rows (any order): the rows from the start of the shift
 * that is still open, or none when the person is not clocked in.
 */
export function openShiftRows(rows: readonly BoardEventRow[]): BoardEventRow[] {
  const last = deriveShifts(effectiveEvents(rows.map(toEvent))).at(-1);
  if (!last?.open) return [];
  return rows.filter((row) => Date.parse(row.occurred_at) >= last.start);
}

/** Whether the rows leave the person's earlier history unknown: none, or they open mid-shift. */
export function startsMidShift(rows: readonly BoardEventRow[]): boolean {
  const first = effectiveEvents(rows.map(toEvent))[0];
  return first === undefined || first.type !== "clock_in";
}

/**
 * Pages backwards (newest first) until the clock-in that opens the still-open
 * shift is found, the person turns out not to be clocked in, or `max` events
 * were read (then the rows read so far are kept). `fetchChunk` returns up to
 * `size` rows, newest first, skipping `offset`.
 */
export async function findOpenShiftRows(
  fetchChunk: (offset: number, size: number) => Promise<BoardEventRow[]>,
  chunk = OLDER_CHUNK,
  max = OLDER_MAX,
): Promise<BoardEventRow[]> {
  let rows: BoardEventRow[] = [];
  for (let offset = 0; offset < max; offset += chunk) {
    const page = await fetchChunk(offset, Math.min(chunk, max - offset));
    rows = [...page.toReversed(), ...rows];
    const last = deriveShifts(effectiveEvents(rows.map(toEvent))).at(-1);
    // Not clocked in (the newest events close the shift): nothing to keep.
    if (last && !last.open) return [];
    if (!startsMidShift(rows) || page.length < Math.min(chunk, max - offset)) break;
  }
  // Start not found within the bound: keep what was read.
  return startsMidShift(rows) ? rows : openShiftRows(rows);
}

/**
 * For a period that is over: per person whose shift from before `startedBefore`
 * is still open in `rows` (their events up to `until`), the events after it up
 * to the stop.
 */
export async function loadRowsToStop(
  supabase: Supabase,
  organizationId: string,
  rows: readonly BoardEventRow[],
  { until, startedBefore }: { until: number; startedBefore: number },
): Promise<BoardEventRow[]> {
  const byEmployee = new Map<string, ClockEvent[]>();
  for (const row of rows) {
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push(toEvent(row));
    byEmployee.set(row.employee_id, list);
  }
  const open = [...byEmployee].flatMap(([employeeId, events]) => {
    const since = openAtEnd(events, startedBefore);
    return since === null ? [] : [{ employeeId, events, since }];
  });
  const later = await mapWithLimit(open, PARALLEL, ({ employeeId, events, since }) =>
    readToStop(events, since, toEvent, async (offset, size) => {
      const { data, error } = await supabase
        .from("clock_events")
        .select(BOARD_EVENT_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("employee_id", employeeId)
        .gte("occurred_at", new Date(until).toISOString())
        .order("occurred_at")
        .order("id")
        .range(offset, offset + size - 1);
      if (error) throw new Error(`clock_events_unavailable:${error.code}`);
      return data;
    }),
  );
  return later.flat();
}

/**
 * Events for the Vandaag board: everything since `since` (all pages), plus,
 * for anyone who may have been clocked in before that, the events of the shift
 * that is still open. A shift left open on Friday is still "clocked in" on
 * Monday in the database, so the board must not forget it with a fixed window.
 * With `until` (exclusive, epoch ms) the window also ends there, for looking
 * at a past week; the lookup for a shift open before `since` is unchanged.
 */
export async function loadBoardEventRows(
  supabase: Supabase,
  organizationId: string,
  employeeIds: readonly string[],
  since: number,
  until?: number,
  /** `openShiftLookup: false` skips the look for a shift left open before `since` (a past-week view has no use for it). */
  { openShiftLookup = true }: { openShiftLookup?: boolean } = {},
): Promise<BoardEventRow[]> {
  if (employeeIds.length === 0) return [];
  const sinceIso = new Date(since).toISOString();
  // The people of a large team do not fit in one address: read them in groups.
  const groups = await mapWithLimit(
    idGroups([...new Set(employeeIds)]),
    PARALLEL_GROUPS,
    (ids) =>
      allPagesSince<"occurred_at", BoardEventRow>(
        "clock_events",
        "occurred_at",
        sinceIso,
        (from, after) => {
          const query = supabase
            .from("clock_events")
            .select(BOARD_EVENT_COLUMNS)
            .eq("organization_id", organizationId)
            .in("employee_id", ids)
            .gte("occurred_at", from)
            .or(after);
          return (
            until === undefined
              ? query
              : query.lt("occurred_at", new Date(until).toISOString())
          )
            .order("occurred_at")
            .order("id")
            .limit(PAGE_SIZE);
        },
      ),
  );
  // Back to one order over everybody, as a single read would give it.
  const windowRows = groups
    .flat()
    .sort(
      (a, b) =>
        Date.parse(a.occurred_at) - Date.parse(b.occurred_at) ||
        a.id.localeCompare(b.id),
    );

  const byEmployee = new Map<string, BoardEventRow[]>();
  for (const row of windowRows) {
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push(row);
    byEmployee.set(row.employee_id, list);
  }
  const candidates = openShiftLookup
    ? employeeIds.filter((id) => startsMidShift(byEmployee.get(id) ?? []))
    : [];

  const older: BoardEventRow[] = [];
  for (let index = 0; index < candidates.length; index += PARALLEL) {
    const batch = candidates.slice(index, index + PARALLEL);
    const results = await Promise.all(
      batch.map(async (employeeId) => {
        return findOpenShiftRows(async (offset, size) => {
          const { data, error } = await supabase
            .from("clock_events")
            .select(BOARD_EVENT_COLUMNS)
            .eq("organization_id", organizationId)
            .eq("employee_id", employeeId)
            .lt("occurred_at", sinceIso)
            .order("occurred_at", { ascending: false })
            .order("id", { ascending: false })
            .range(offset, offset + size - 1);
          if (error) throw new Error(`clock_events_unavailable:${error.code}`);
          return data;
        });
      }),
    );
    for (const rows of results) older.push(...rows);
  }
  return [...older, ...windowRows];
}
