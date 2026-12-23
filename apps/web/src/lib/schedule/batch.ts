import { SCHEDULES_FOR_MAX_EMPLOYEES, schedulesFor, type CloxaClient } from "@cloxa/db";

import { idGroups, mapWithLimit } from "@/lib/supabase/groups";

/** One planned block as rpc_schedule_for returns it (the callers' existing shape). */
export interface PlannedRow {
  day: string;
  start_at: string;
  end_at: string;
}

const DAY_MS = 86_400_000;
/** Rows of one response page (PostgREST's max_rows). */
const PAGE_ROWS = 1000;
/** A full-time day is two blocks: before and after the lunch break. */
const BLOCKS_PER_DAY = 2;
/** Calls in flight at once: a very large org must not fire them all at the database. */
const PARALLEL = 4;

/**
 * People per call, so that their plan normally fits in one page. A longer plan is
 * still complete (`schedulesFor` pages), but every page expands the whole call
 * again in the database.
 */
function peoplePerCall(from: string, to: string): number {
  const days =
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  const people = Math.floor(PAGE_ROWS / (days * BLOCKS_PER_DAY));
  return Math.max(1, Math.min(SCHEDULES_FOR_MAX_EMPLOYEES, people));
}

/**
 * Planned blocks of many employees with a few database calls instead of one per
 * person. Same rows as `scheduleFor` per employee; everyone asked for has an
 * entry (empty when there is no plan). Employees the caller may not see have no
 * rows: the database drops them silently.
 */
export async function loadSchedules(
  supabase: CloxaClient,
  input: {
    organizationId: string;
    employeeIds: readonly string[];
    from: string;
    to: string;
  },
): Promise<Map<string, PlannedRow[]>> {
  const byEmployee = new Map<string, PlannedRow[]>();
  const ids = [...new Set(input.employeeIds)];
  for (const id of ids) byEmployee.set(id, []);
  const results = await mapWithLimit(
    idGroups(ids, peoplePerCall(input.from, input.to)),
    PARALLEL,
    (employeeIds) =>
      schedulesFor(supabase, {
        organizationId: input.organizationId,
        employeeIds,
        from: input.from,
        to: input.to,
      }),
  );
  for (const rows of results) {
    for (const row of rows) {
      byEmployee.get(row.employeeId)?.push({
        day: row.day,
        start_at: row.startAt,
        end_at: row.endAt,
      });
    }
  }
  return byEmployee;
}
