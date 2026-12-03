import {
  deriveShifts,
  effectiveEvents,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
} from "@cloxa/domain";

import { allPages } from "@/lib/supabase/paginate";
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

/** How many events before the window to read per person when looking for an open shift. */
const OLDER_EVENTS = 40;
const PARALLEL = 20;

function toEvent(row: BoardEventRow): ClockEvent {
  return {
    id: row.id,
    type: row.type as ClockEventType,
    occurredAt: Date.parse(row.occurred_at),
    employeeId: row.employee_id,
    siteId: row.site_id,
    source: row.source as ClockEventSource,
    ...(row.supersedes_event_id ? { supersedesEventId: row.supersedes_event_id } : {}),
    ...(row.correction_id ? { correctionId: row.correction_id } : {}),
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
 * Events for the Vandaag board: everything since `since` (all pages), plus,
 * for anyone who may have been clocked in before that, the events of the shift
 * that is still open. A shift left open on Friday is still "clocked in" on
 * Monday in the database, so the board must not forget it with a fixed window.
 */
export async function loadBoardEventRows(
  supabase: Supabase,
  organizationId: string,
  employeeIds: readonly string[],
  since: number,
): Promise<BoardEventRow[]> {
  if (employeeIds.length === 0) return [];
  const sinceIso = new Date(since).toISOString();
  const windowRows = await allPages<BoardEventRow>("clock_events", (from, to) =>
    supabase
      .from("clock_events")
      .select(BOARD_EVENT_COLUMNS)
      .eq("organization_id", organizationId)
      .in("employee_id", [...employeeIds])
      .gte("occurred_at", sinceIso)
      .order("occurred_at")
      .order("id")
      .range(from, to),
  );

  const byEmployee = new Map<string, BoardEventRow[]>();
  for (const row of windowRows) {
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push(row);
    byEmployee.set(row.employee_id, list);
  }
  const candidates = employeeIds.filter((id) =>
    startsMidShift(byEmployee.get(id) ?? []),
  );

  const older: BoardEventRow[] = [];
  for (let index = 0; index < candidates.length; index += PARALLEL) {
    const batch = candidates.slice(index, index + PARALLEL);
    const results = await Promise.all(
      batch.map(async (employeeId) => {
        const { data, error } = await supabase
          .from("clock_events")
          .select(BOARD_EVENT_COLUMNS)
          .eq("organization_id", organizationId)
          .eq("employee_id", employeeId)
          .lt("occurred_at", sinceIso)
          .order("occurred_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(OLDER_EVENTS);
        if (error) throw new Error(`clock_events_unavailable:${error.code}`);
        return openShiftRows(data.toReversed());
      }),
    );
    for (const rows of results) older.push(...rows);
  }
  return [...older, ...windowRows];
}
