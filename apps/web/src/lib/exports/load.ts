import "server-only";

import { exportCorrections, scheduleFor, type CloxaClient } from "@cloxa/db";
import { effectiveEvents, type ClockEvent } from "@cloxa/domain";
import { brusselsLocalToInstant } from "@cloxa/i18n";
import { appliesTo, interimAgency, isModuleId, type ModuleId } from "@cloxa/modules";

import type { ActiveMembership } from "@/lib/auth/routing";
import { openAtEnd, readToStop } from "@/lib/clock/read-to-stop";
import { clockEventFromRow, type ClockEventRow } from "@/lib/modules/events";
import { loadEnabledModules } from "@/lib/modules/load";
import { loadSchedules } from "@/lib/schedule/batch";
import { mapWithLimit } from "@/lib/supabase/groups";
import { allPagesSince, PAGE_SIZE } from "@/lib/supabase/paginate";

import { addDays, brusselsDayStart, type ExportPeriod } from "./brussels";
import { rawCorrectionsSchema, type RawCorrection } from "./corrections";
import type {
  SnapshotEmployee,
  SnapshotInput,
  SnapshotModules,
  SnapshotPlannedBlock,
} from "./snapshot";

/** PostgREST returns at most this many rows per request (supabase/config.toml max_rows). */
const PAGE = 1000;
/** Refuse instead of building an export nobody can open (the 10 MiB cap comes first anyway). */
const MAX_PAGES = 200;
/** A shift that starts on the last day may end the next day; a later stop is read apart. */
const LOOKAHEAD_MS = 48 * 3600_000;
const IN_CHUNK = 100;
/** People whose late stop is looked up at once. */
const PARALLEL = 10;

const EVENT_COLUMNS =
  "id, type, occurred_at, server_at, employee_id, site_id, source, supersedes_event_id, correction_id, work_location";

type EventRow = ClockEventRow;

interface PageResult<T> {
  data: T[] | null;
  error: { code: string } | null;
}

async function allPages<T>(
  label: string,
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error } = await fetchPage(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(`${label}_unavailable:${error.code}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
  throw new Error("too_many_events");
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

const toClockEvent = (row: EventRow): ClockEvent => clockEventFromRow(row);

/** Sites a privileged member may export: the whole org for owner/admin, managed sites for a manager. */
export async function loadExportableSites(
  supabase: CloxaClient,
  membership: ActiveMembership,
): Promise<{ id: string; name: string }[]> {
  let managedIds: string[] | null = null;
  if (membership.role !== "owner" && membership.role !== "admin") {
    const managed = await allPages<{ site_id: string }>(
      "site_assignments",
      (from, to) =>
        supabase
          .from("site_assignments")
          .select("site_id")
          .eq("membership_id", membership.id)
          .order("id")
          .range(from, to),
    );
    if (managed.length === 0) return [];
    managedIds = managed.map((row) => row.site_id);
  }

  return allPages<{ id: string; name: string }>("sites", (from, to) => {
    let query = supabase
      .from("sites")
      .select("id, name")
      .eq("organization_id", membership.organizationId);
    if (managedIds) query = query.in("id", managedIds);
    return query.order("name").order("id").range(from, to);
  });
}

export interface LoadSnapshotOptions {
  readonly organizationId: string;
  readonly createdBy: string;
  readonly generatedAt: number;
  readonly period: ExportPeriod;
  /** Null: every site. */
  readonly siteIds: readonly string[] | null;
  /** Only these employees (a self export). Otherwise everyone RLS lets the caller see. */
  readonly employeeIds?: readonly string[];
  /**
   * Add the enabled modules' columns (ADR 008). Off for self exports, which
   * stay the plain hours.
   */
  readonly withModules?: boolean;
  /** Only this interim agency's workers; needs `withModules` and the interim module. */
  readonly interimAgency?: string | null;
  /**
   * Add the correction history (a v2 export). Off for self exports, which stay
   * v1 and the plain hours.
   */
  readonly withCorrections?: boolean;
}

/**
 * Everything `buildExportContent` needs, read as the caller through RLS. The
 * database still decides what the caller may see; this only asks.
 */
export async function loadSnapshotInput(
  supabase: CloxaClient,
  options: LoadSnapshotOptions,
): Promise<SnapshotInput> {
  const { organizationId, period, siteIds, employeeIds } = options;
  // One cut for everything: events recorded by then (server_at) and corrections
  // decided by then (decided_at, and all their events recorded by then; the
  // database applies it before its cap). The events are read first, the
  // corrections after, and a correction whose events are not all among the ones
  // read (it was approved in between) is left out, so what is listed always
  // matches the hours that are reported.
  const cutoff = new Date(options.generatedAt).toISOString();
  const windowStart = new Date(brusselsDayStart(period.from)).toISOString();
  const windowEnd = new Date(
    brusselsDayStart(addDays(period.to, 1)) + LOOKAHEAD_MS,
  ).toISOString();

  const eventRows = await allPagesSince<"occurred_at", EventRow>(
    "clock_events",
    "occurred_at",
    windowStart,
    (from, after) => {
      let query = supabase
        .from("clock_events")
        .select(EVENT_COLUMNS)
        .eq("organization_id", organizationId)
        .gte("occurred_at", from)
        .or(after)
        .lt("occurred_at", windowEnd)
        .lte("server_at", cutoff);
      if (employeeIds) query = query.in("employee_id", [...employeeIds]);
      return query.order("occurred_at").order("id").limit(PAGE_SIZE);
    },
  );

  // A correction may have moved an event out of the window; its superseding
  // event is still needed so the original stops counting.
  const correctionRows = await allPagesSince<"server_at", EventRow>(
    "clock_events",
    "server_at",
    windowStart,
    (from, after) => {
      let query = supabase
        .from("clock_events")
        .select(EVENT_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("source", "correction")
        .gte("server_at", from)
        .or(after)
        .lte("server_at", cutoff);
      if (employeeIds) query = query.in("employee_id", [...employeeIds]);
      return query.order("server_at").order("id").limit(PAGE_SIZE);
    },
  );

  const byId = new Map<string, ClockEvent>();
  for (const row of [...eventRows, ...correctionRows])
    byId.set(row.id, toClockEvent(row));
  const lateEvents = await loadLateStops(supabase, {
    organizationId,
    events: [...byId.values()],
    windowEnd,
    cutoff,
    startedBefore: brusselsDayStart(addDays(period.to, 1)),
  });
  for (const event of lateEvents) byId.set(event.id, event);
  const events = [...byId.values()];

  let corrections: RawCorrection[] | undefined;
  if (options.withCorrections) {
    corrections = rawCorrectionsSchema
      .parse(
        await exportCorrections(supabase, {
          organizationId,
          windowStart,
          windowEnd,
          siteIds: siteIds === null ? null : [...siteIds],
          cutoff,
        }),
      )
      .filter(
        (correction) =>
          Date.parse(correction.decided_at) <= options.generatedAt &&
          correction.results.every((result) => byId.has(result.id)),
      );
  }

  const siteRows = await allPages<{ id: string; name: string }>("sites", (from, to) =>
    supabase
      .from("sites")
      .select("id, name")
      .eq("organization_id", organizationId)
      .order("id")
      .range(from, to),
  );
  const siteNames = new Map(siteRows.map((site) => [site.id, site.name]));

  // Candidates: clocked in at an exported site, or assigned to one.
  const candidates = new Set<string>(employeeIds ?? []);
  if (!employeeIds) {
    const inScope = (siteId: string) => siteIds === null || siteIds.includes(siteId);
    for (const event of events) {
      if (event.type === "clock_in" && inScope(event.siteId)) {
        candidates.add(event.employeeId);
      }
    }
    // Paged: someone who never clocked in is only known from these rows.
    const assignmentRows = await allPages<{ employee_id: string | null }>(
      "site_assignments",
      (from, to) => {
        let query = supabase
          .from("site_assignments")
          .select("employee_id")
          .eq("organization_id", organizationId)
          .not("employee_id", "is", null);
        if (siteIds !== null) query = query.in("site_id", [...siteIds]);
        return query.order("id").range(from, to);
      },
    );
    for (const row of assignmentRows) {
      if (row.employee_id) candidates.add(row.employee_id);
    }
  }

  // Someone who left, was unassigned, or only has a clock-out or a rejected
  // request in the period still has their corrections listed.
  for (const correction of corrections ?? []) candidates.add(correction.employee_id);

  const enabled = options.withModules
    ? await loadEnabledModules(supabase, organizationId)
    : [];
  const statutes = new Map<string, string>();
  let employees: SnapshotEmployee[] = [];
  for (const ids of chunks([...candidates], IN_CHUNK)) {
    const { data, error } = await supabase
      .from("employees")
      .select("id, display_name, employee_code, statute")
      .eq("organization_id", organizationId)
      .in("id", ids);
    if (error) throw new Error(`employees_unavailable:${error.code}`);
    for (const row of data) {
      employees.push({ id: row.id, code: row.employee_code, name: row.display_name });
      statutes.set(row.id, row.statute);
    }
  }

  let modules: SnapshotModules | null = null;
  if (enabled.length > 0) {
    const data = await loadModuleDataFor(
      supabase,
      organizationId,
      employees.map((employee) => employee.id),
    );
    const agency = options.interimAgency ?? null;
    if (agency !== null) {
      // The interim statute and that agency, as the database checks too.
      employees = employees.filter(
        (employee) =>
          statutes.get(employee.id) === "interim" &&
          interimAgency(data.get(employee.id)?.get("interim")) === agency,
      );
    }
    const needYear = employees.filter((employee) =>
      enabled.some(
        ({ module }) =>
          module.needsYearToDate &&
          appliesTo(module, statutes.get(employee.id) ?? "other"),
      ),
    );
    modules = {
      enabled,
      statutes,
      data,
      yearEvents: await loadYearEvents(supabase, {
        organizationId,
        periodFrom: period.from,
        windowEnd,
        cutoff,
        employeeIds: needYear.map((employee) => employee.id),
        lateEvents,
      }),
      interimAgency: agency,
    };
  }

  // A self export (explicit employeeIds, from /app) uses the single read: it
  // works without manager MFA, which the batch read requires of privileged
  // callers. Manager exports use the batched read (the database only returns
  // people the caller may see).
  const plans = employeeIds
    ? new Map(
        await Promise.all(
          employees.map(
            async (employee) =>
              [
                employee.id,
                await scheduleFor(supabase, {
                  employeeId: employee.id,
                  from: period.from,
                  to: period.to,
                }),
              ] as const,
          ),
        ),
      )
    : await loadSchedules(supabase, {
        organizationId,
        employeeIds: employees.map((employee) => employee.id),
        from: period.from,
        to: period.to,
      });
  const planned: SnapshotPlannedBlock[] = [];
  for (const [employeeId, rows] of plans) {
    for (const row of rows) {
      planned.push({
        employeeId,
        day: row.day,
        start: Date.parse(row.start_at),
        end: Date.parse(row.end_at),
      });
    }
  }

  const visible = new Set(employees.map((employee) => employee.id));
  return {
    organizationId,
    createdBy: options.createdBy,
    generatedAt: options.generatedAt,
    period,
    siteIds,
    siteNames,
    employees,
    events: events.filter((event) => visible.has(event.employeeId)),
    planned: planned.filter((block) => visible.has(block.employeeId)),
    modules,
    ...(corrections === undefined ? {} : { corrections }),
  };
}

/**
 * Shifts of the period that stopped after the window that was read: the events
 * up to that stop, or the export would call them still open.
 */
async function loadLateStops(
  supabase: CloxaClient,
  query: {
    organizationId: string;
    events: readonly ClockEvent[];
    windowEnd: string;
    cutoff: string;
    startedBefore: number;
  },
): Promise<ClockEvent[]> {
  if (query.windowEnd >= query.cutoff) return [];
  const windowEnd = Date.parse(query.windowEnd);
  const byEmployee = new Map<string, ClockEvent[]>();
  // The corrections among the events can lie after the window: they replace, but
  // a clock-in of theirs says nothing about the shift that was open there.
  for (const event of effectiveEvents(query.events)) {
    if (event.occurredAt >= windowEnd) continue;
    const list = byEmployee.get(event.employeeId) ?? [];
    list.push(event);
    byEmployee.set(event.employeeId, list);
  }
  const open = [...byEmployee].flatMap(([employeeId, events]) => {
    const since = openAtEnd(events, query.startedBefore);
    return since === null ? [] : [{ employeeId, events, since }];
  });
  const later = await mapWithLimit(open, PARALLEL, ({ employeeId, events, since }) =>
    readToStop<EventRow>(events, since, toClockEvent, async (offset, size) => {
      const { data, error } = await supabase
        .from("clock_events")
        .select(EVENT_COLUMNS)
        .eq("organization_id", query.organizationId)
        .eq("employee_id", employeeId)
        .gte("occurred_at", query.windowEnd)
        .lte("server_at", query.cutoff)
        .order("occurred_at")
        .order("id")
        .range(offset, offset + size - 1);
      if (error) throw new Error(`clock_events_unavailable:${error.code}`);
      return data;
    }),
  );
  return later.flat().map(toClockEvent);
}

/** Module data of these employees, per employee and module. */
async function loadModuleDataFor(
  supabase: CloxaClient,
  organizationId: string,
  employeeIds: readonly string[],
): Promise<Map<string, Map<ModuleId, unknown>>> {
  const byEmployee = new Map<string, Map<ModuleId, unknown>>();
  for (const ids of chunks(employeeIds, IN_CHUNK)) {
    const { data, error } = await supabase
      .from("employee_module_data")
      .select("employee_id, module, data")
      .eq("organization_id", organizationId)
      .in("employee_id", ids);
    if (error) throw new Error(`employee_module_data_unavailable:${error.code}`);
    for (const row of data) {
      if (!isModuleId(row.module)) continue;
      const entry = byEmployee.get(row.employee_id) ?? new Map<ModuleId, unknown>();
      entry.set(row.module, row.data);
      byEmployee.set(row.employee_id, entry);
    }
  }
  return byEmployee;
}

/**
 * Events from 1 January of the period's first year up to the export window's
 * end, for the year-to-date columns; corrections made since then too, so a
 * moved event stops counting.
 */
async function loadYearEvents(
  supabase: CloxaClient,
  query: {
    organizationId: string;
    periodFrom: string;
    windowEnd: string;
    cutoff: string;
    employeeIds: readonly string[];
    /** Of anyone in the export: only those of `employeeIds` are used. */
    lateEvents: readonly ClockEvent[];
  },
): Promise<Map<string, ClockEvent[]>> {
  const byEmployee = new Map<string, ClockEvent[]>();
  if (query.employeeIds.length === 0) return byEmployee;
  const newYear = brusselsLocalToInstant(
    `${query.periodFrom.slice(0, 4)}-01-01`,
    "00:00",
  );
  const yearStart = new Date(newYear.getTime() - LOOKAHEAD_MS).toISOString();

  const byId = new Map<string, ClockEvent>();
  for (const ids of chunks(query.employeeIds, IN_CHUNK)) {
    const rows = await allPagesSince<"occurred_at", EventRow>(
      "clock_events",
      "occurred_at",
      yearStart,
      (from, after) =>
        supabase
          .from("clock_events")
          .select(EVENT_COLUMNS)
          .eq("organization_id", query.organizationId)
          .in("employee_id", ids)
          .gte("occurred_at", from)
          .or(after)
          .lt("occurred_at", query.windowEnd)
          .lte("server_at", query.cutoff)
          .order("occurred_at")
          .order("id")
          .limit(PAGE_SIZE),
    );
    const corrections = await allPagesSince<"server_at", EventRow>(
      "clock_events",
      "server_at",
      yearStart,
      (from, after) =>
        supabase
          .from("clock_events")
          .select(EVENT_COLUMNS)
          .eq("organization_id", query.organizationId)
          .in("employee_id", ids)
          .eq("source", "correction")
          .gte("server_at", from)
          .or(after)
          .lte("server_at", query.cutoff)
          .order("server_at")
          .order("id")
          .limit(PAGE_SIZE),
    );
    for (const row of [...rows, ...corrections]) byId.set(row.id, toClockEvent(row));
  }
  const asked = new Set(query.employeeIds);
  for (const event of query.lateEvents) {
    if (asked.has(event.employeeId)) byId.set(event.id, event);
  }
  for (const event of byId.values()) {
    const list = byEmployee.get(event.employeeId) ?? [];
    list.push(event);
    byEmployee.set(event.employeeId, list);
  }
  return byEmployee;
}
