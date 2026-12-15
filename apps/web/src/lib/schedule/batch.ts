import { SCHEDULES_FOR_MAX_EMPLOYEES, schedulesFor, type CloxaClient } from "@cloxa/db";

/** One planned block as rpc_schedule_for returns it (the callers' existing shape). */
export interface PlannedRow {
  day: string;
  start_at: string;
  end_at: string;
}

/**
 * Planned blocks of many employees with one database call per 500 people,
 * instead of one per person. Same rows as `scheduleFor` per employee; everyone
 * asked for has an entry (empty when there is no plan). Employees the caller
 * may not see have no rows: the database drops them silently.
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
  // Chunks one after the other: a very large org must not fire every 500-id
  // chunk at the database at once.
  const results: Awaited<ReturnType<typeof schedulesFor>>[] = [];
  for (let index = 0; index < ids.length; index += SCHEDULES_FOR_MAX_EMPLOYEES) {
    results.push(
      await schedulesFor(supabase, {
        organizationId: input.organizationId,
        employeeIds: ids.slice(index, index + SCHEDULES_FOR_MAX_EMPLOYEES),
        from: input.from,
        to: input.to,
      }),
    );
  }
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
