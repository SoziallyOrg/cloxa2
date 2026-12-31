/**
 * Build a `cloxa.export.v1` or `v2` snapshot from raw clock events, planned
 * blocks and (v2) the correction history. Pure: the loader does the I/O,
 * `@cloxa/domain` does the shift math, this module only groups, filters and
 * names things. Without `corrections` in the input the result is v1.
 *
 * Plans have no site. In a site-filtered v2 export, a day on which the person
 * also worked at a site outside the export gets no plan and no deviation (null,
 * ADR 011 amendment): comparing part of the day with the whole-day plan would
 * show a shortfall that isn't there. A day worked only elsewhere gets no row.
 */
import {
  brusselsDayKey,
  deriveShifts,
  deviationFromSchedule,
  effectiveEvents,
  type ClockEvent,
  type PlannedBlock,
  type Shift,
} from "@cloxa/domain";

import { exportModules, type EnabledModule, type ModuleId } from "@cloxa/modules";

import { brusselsIsoLocal } from "./brussels";
import {
  EXPORT_FORMAT_V1,
  EXPORT_FORMAT_V2,
  EXPORT_TIMEZONE,
  type ExportContent,
  type ExportCorrection,
  type ExportRow,
  type ExportRowV2,
  type ExportShift,
  type ExportShiftV2,
} from "./content";
import { buildCorrections, touchedInstants, type RawCorrection } from "./corrections";

export interface SnapshotEmployee {
  readonly id: string;
  readonly code: string | null;
  readonly name: string;
}

export interface SnapshotPlannedBlock extends PlannedBlock {
  readonly employeeId: string;
  /** Brussels day the block is planned on (an overnight block keeps its start day). */
  readonly day: string;
}

/** The modules part of an export (ADR 008); absent when no module is on. */
export interface SnapshotModules {
  /** The enabled modules, in registry order; at least one. */
  readonly enabled: readonly EnabledModule[];
  /** Each exported employee's statute: modules apply per statute. */
  readonly statutes: ReadonlyMap<string, string>;
  /** Saved module data per employee and module. */
  readonly data: ReadonlyMap<string, ReadonlyMap<ModuleId, unknown>>;
  /**
   * Events from 1 January of the period's first year, for employees whose
   * modules need year-to-date time (students); superseded ones included.
   */
  readonly yearEvents: ReadonlyMap<string, readonly ClockEvent[]>;
  /** Set when the export holds only this interim agency's workers. */
  readonly interimAgency: string | null;
}

export interface SnapshotInput {
  readonly organizationId: string;
  readonly createdBy: string;
  readonly generatedAt: number;
  readonly period: { readonly from: string; readonly to: string };
  /** Null: every site. Otherwise only shifts that started at one of these. */
  readonly siteIds: readonly string[] | null;
  readonly siteNames: ReadonlyMap<string, string>;
  /** Everyone who may get a row: assigned to a selected site or clocked at one. */
  readonly employees: readonly SnapshotEmployee[];
  /** All fetched events of those employees, superseded and void ones included. */
  readonly events: readonly ClockEvent[];
  readonly planned: readonly SnapshotPlannedBlock[];
  readonly modules?: SnapshotModules | null;
  /**
   * The correction history as `rpc_export_corrections` returned it. Present
   * (even empty) makes the export v2; absent keeps v1 (self exports).
   */
  readonly corrections?: readonly RawCorrection[] | null;
}

function compare(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Instants a correction touched: the events it replaced or removed. */
function supersededInstants(events: readonly ClockEvent[]): number[] {
  const byId = new Map(events.map((event) => [event.id, event]));
  const instants: number[] = [];
  for (const event of events) {
    if (event.supersedesEventId === undefined) continue;
    const target = byId.get(event.supersedesEventId);
    if (target !== undefined) instants.push(target.occurredAt);
  }
  return instants;
}

/**
 * `legacyTouched` is the v1 rule: a shift is edited when a superseded instant
 * lies inside it. v2 passes null and relies on `linked` (the approved
 * corrections tied to the shift by event ids, see `linkShift`).
 */
function toExportShift(
  shift: Shift,
  siteId: string,
  siteNames: ReadonlyMap<string, string>,
  legacyTouched: readonly number[] | null,
  linked: readonly string[],
): ExportShiftV2 {
  const lastBreak = shift.breaks.at(-1);
  // The stop, else the last event of the open shift.
  const referenceEnd = shift.end ?? lastBreak?.end ?? lastBreak?.start ?? shift.start;
  const edited =
    shift.edited ||
    (legacyTouched === null
      ? linked.length > 0
      : legacyTouched.some(
          (instant) => instant >= shift.start && instant <= referenceEnd,
        ));
  return {
    site_id: siteId,
    site_name: siteNames.get(siteId) ?? "",
    start_utc: new Date(shift.start).toISOString(),
    end_utc: shift.end === null ? null : new Date(shift.end).toISOString(),
    start_local: brusselsIsoLocal(shift.start),
    end_local: shift.end === null ? null : brusselsIsoLocal(shift.end),
    // Nothing to count before the stop (ADR 020).
    break_ms: shift.open ? null : shift.breakMs,
    gross_ms: shift.open ? null : shift.grossMs,
    net_ms: shift.open ? null : shift.netMs,
    edited,
    open: shift.open,
    overnight: shift.overnight,
    correction_ids: [...linked],
  };
}

/** A shift's claim on events: its effective event ids and everything they replaced. */
interface ShiftOwner {
  readonly shift: Shift;
  /** Effective events of the shift, plus every event they superseded (the chain). */
  readonly ids: ReadonlySet<string>;
  /** The shift owns instants from its start up to the next shift's start. */
  readonly until: number;
}

function ownersOf(
  shifts: readonly Shift[],
  effective: readonly ClockEvent[],
  raw: readonly ClockEvent[],
): { owners: ShiftOwner[]; all: ReadonlySet<string> } {
  const byId = new Map(raw.map((event) => [event.id, event]));
  const all = new Set<string>();
  const owners = shifts.map((shift, index): ShiftOwner => {
    const until = shifts[index + 1]?.start ?? Number.POSITIVE_INFINITY;
    const ids = new Set<string>();
    for (const event of effective) {
      if (event.occurredAt < shift.start || event.occurredAt >= until) continue;
      // Follow the supersedes chain back to the first event (cycle-safe).
      for (
        let current: ClockEvent | undefined = event;
        current !== undefined && !ids.has(current.id);
        current =
          current.supersedesEventId === undefined
            ? undefined
            : byId.get(current.supersedesEventId)
      ) {
        ids.add(current.id);
        all.add(current.id);
      }
    }
    return { shift, ids, until };
  });
  return { owners, all };
}

/**
 * Tie a correction to a shift by event ids: one of the correction's events is
 * an event of the shift or one an event of the shift replaced (so chained
 * corrections each find the shift, and an unrelated later shift never does).
 * An event that belongs to no shift at all (a removed clock-out) is placed by
 * its time: inside the span from the shift's start to the next shift's start.
 */
function linkShift(
  owner: ShiftOwner,
  all: ReadonlySet<string>,
  correction: ExportCorrection,
): boolean {
  for (const change of correction.changes) {
    for (const side of [change.original, change.new]) {
      if (side === null || side.id === null) continue;
      if (owner.ids.has(side.id)) return true;
      if (!all.has(side.id)) {
        const at = Date.parse(side.occurred_utc);
        if (at >= owner.shift.start && at < owner.until) return true;
      }
    }
  }
  return false;
}

interface DayBucket {
  shifts: Shift[];
  exportShifts: ExportShiftV2[];
  planned: PlannedBlock[];
}

/** A v1 shift is a v2 shift without its correction references. */
function toV1Shift(shift: ExportShiftV2): ExportShift {
  const v1: Partial<ExportShiftV2> = { ...shift };
  delete v1.correction_ids;
  return v1 as ExportShift;
}

export function buildExportContent(input: SnapshotInput): ExportContent {
  const { period } = input;
  const siteFilter = input.siteIds === null ? null : new Set(input.siteIds);
  const inPeriod = (day: string) => day >= period.from && day <= period.to;
  const withCorrections = input.corrections !== undefined && input.corrections !== null;
  // With a site list, a correction is listed only when one of its events is at
  // one of those sites (the database asks the same of a stored export; a
  // correction that touches a managed and an unmanaged site stays whole).
  const touchesSelectedSite = (correction: ExportCorrection) =>
    siteFilter === null ||
    correction.changes.some(
      (change) =>
        (change.original !== null && siteFilter.has(change.original.site_id)) ||
        (change.new !== null && siteFilter.has(change.new.site_id)),
    );
  const built: ExportCorrection[] = withCorrections
    ? buildCorrections(
        input.corrections ?? [],
        new Map(input.employees.map((employee) => [employee.id, employee])),
        input.siteNames,
      ).filter(touchesSelectedSite)
    : [];
  const correctionsByEmployee = new Map<string, ExportCorrection[]>();
  for (const correction of built) {
    const list = correctionsByEmployee.get(correction.employee_id) ?? [];
    list.push(correction);
    correctionsByEmployee.set(correction.employee_id, list);
  }
  // Corrections tied to an exported shift, approved or rejected: always listed.
  const referenced = new Set<string>();

  const eventsByEmployee = new Map<string, ClockEvent[]>();
  for (const event of input.events) {
    const list = eventsByEmployee.get(event.employeeId) ?? [];
    list.push(event);
    eventsByEmployee.set(event.employeeId, list);
  }

  const plannedByEmployee = new Map<string, SnapshotPlannedBlock[]>();
  for (const block of input.planned) {
    const list = plannedByEmployee.get(block.employeeId) ?? [];
    list.push(block);
    plannedByEmployee.set(block.employeeId, list);
  }

  const employees = [...input.employees].sort(
    (a, b) => compare(a.name, b.name) || compare(a.id, b.id),
  );

  const rows: ExportRowV2[] = [];

  for (const employee of employees) {
    const days = new Map<string, DayBucket>();
    const bucket = (day: string) => {
      let entry = days.get(day);
      if (entry === undefined) {
        entry = { shifts: [], exportShifts: [], planned: [] };
        days.set(day, entry);
      }
      return entry;
    };

    const raw = eventsByEmployee.get(employee.id) ?? [];
    const effective = effectiveEvents(raw);
    const touched = withCorrections ? null : supersededInstants(raw);
    const clockIns = effective.filter((event) => event.type === "clock_in");
    const derived = deriveShifts(effective);
    const { owners, all } = ownersOf(derived, effective, raw);
    const own = correctionsByEmployee.get(employee.id) ?? [];

    // Days in the period with a shift that started at a site outside the export.
    const workedElsewhere = new Set<string>();

    derived.forEach((shift, index) => {
      const day = brusselsDayKey(shift.start);
      if (!inPeriod(day)) return;
      const clockIn = clockIns.find((event) => event.occurredAt === shift.start);
      if (clockIn === undefined) return;
      if (siteFilter !== null && !siteFilter.has(clockIn.siteId)) {
        workedElsewhere.add(day);
        return;
      }
      const entry = bucket(day);
      entry.shifts.push(shift);
      const owner = owners[index];
      const tied =
        owner === undefined ? [] : own.filter((c) => linkShift(owner, all, c));
      for (const correction of tied) referenced.add(correction.id);
      entry.exportShifts.push(
        toExportShift(
          shift,
          clockIn.siteId,
          input.siteNames,
          touched,
          tied.filter((c) => c.decision === "approved").map((c) => c.id),
        ),
      );
    });

    for (const block of plannedByEmployee.get(employee.id) ?? []) {
      if (!inPeriod(block.day)) continue;
      bucket(block.day).planned.push({ start: block.start, end: block.end });
    }

    const modules = input.modules ?? null;
    const yearShifts =
      modules === null
        ? []
        : deriveShifts(effectiveEvents(modules.yearEvents.get(employee.id) ?? []));
    const moduleData = modules?.data.get(employee.id);

    for (const day of [...days.keys()].sort(compare)) {
      const entry = days.get(day);
      if (entry === undefined) continue;
      // v1 (self exports, never site-filtered) always has the plan.
      const comparable = !withCorrections || !workedElsewhere.has(day);
      const planned = comparable ? entry.planned : [];
      const deviation = deviationFromSchedule(entry.shifts, planned);
      // A shift still open: the day would show a shortfall that is not there.
      const complete = !entry.shifts.some((shift) => shift.open);
      if (entry.shifts.length === 0 && deviation.plannedMs === 0) continue;
      const rowModules =
        modules === null
          ? null
          : exportModules(
              modules.enabled,
              modules.statutes.get(employee.id) ?? "other",
              // No plan for the modules either: overuren and flexi leave it empty.
              { day, shifts: entry.shifts, planned },
              (id) => moduleData?.get(id) ?? null,
              yearShifts,
            );
      rows.push({
        day,
        employee_id: employee.id,
        employee_code: employee.code,
        employee_name: employee.name,
        shifts: entry.exportShifts,
        planned_ms: comparable ? deviation.plannedMs : null,
        worked_net_ms: deviation.workedNetMs,
        deviation_ms: comparable && complete ? deviation.deltaMs : null,
        edited: entry.exportShifts.some((shift) => shift.edited),
        ...(rowModules === null ? {} : { modules: rowModules }),
      });
    }
  }

  const header = {
    organization_id: input.organizationId,
    created_by: input.createdBy,
    generated_at: new Date(input.generatedAt).toISOString(),
    period: { from: period.from, to: period.to, timezone: EXPORT_TIMEZONE } as const,
    site_ids: input.siteIds === null ? null : [...input.siteIds],
    ...(input.modules
      ? {
          modules: input.modules.enabled.map(({ module }) => module.id).sort(compare),
          ...(input.modules.interimAgency === null
            ? {}
            : { interim_agency: input.modules.interimAgency }),
        }
      : {}),
  };

  if (!withCorrections) {
    return {
      format_version: EXPORT_FORMAT_V1,
      ...header,
      rows: rows.map((row): ExportRow => {
        const { planned_ms } = row;
        // Unreachable: `comparable` is always true without corrections.
        if (planned_ms === null) throw new Error("a v1 row always carries the plan");
        return { ...row, planned_ms, shifts: row.shifts.map(toV1Shift) };
      }),
    };
  }

  // The history lists what touched the period, and anything an entry points at
  // (a shift that began in the period may have been corrected the day after).
  const listed = built.filter(
    (correction) =>
      referenced.has(correction.id) ||
      touchedInstants(correction).some((instant) => inPeriod(brusselsDayKey(instant))),
  );
  return { format_version: EXPORT_FORMAT_V2, ...header, rows, corrections: listed };
}
