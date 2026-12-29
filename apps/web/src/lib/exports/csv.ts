/**
 * CSV rendering of a `cloxa.export.v1` or `v2` snapshot, for Belgian (nl-BE) Excel:
 * UTF-8 with BOM, `;` as separator, CRLF line ends, decimal comma. Fully
 * determined by the snapshot: the same JSON always gives the same bytes.
 *
 * One line per shift; a day with planned time but no shift gets one line
 * without shift columns. Day totals (planned, deviation) sit on the first
 * line of each day only, so summing a column never counts a day twice. A
 * v2 day whose plan is not comparable (null, see `content.ts`) leaves the
 * planned and deviation cells empty. A shift that is still open leaves its
 * minutes, and the day's deviation, empty.
 *
 * Module columns (ADR 008) follow, only for the modules the export lists.
 * Durations and counts are day totals too (first line only); text and ja/nee
 * repeat on every line, so filtering on them keeps the whole day.
 *
 * A v2 export adds a last column with the ids of the corrections that touched
 * the shift, and has a second file (`serializeCorrectionsCsv`): one line per
 * changed event, the correction's own cells repeated on each of its lines.
 */
import { t, type CatalogKey } from "@cloxa/i18n";
import { MODULES, type ExportColumn, type ModuleId } from "@cloxa/modules";

import type {
  ExportContent,
  ExportContentV2,
  ExportCorrection,
  ExportCorrectionEvent,
  ExportShift,
} from "./content";

/** A v1 or v2 row; only v2 may leave the plan empty. */
type ExportRow = ExportContent["rows"][number];

const BOM = "﻿";
const SEPARATOR = ";";
const EOL = "\r\n";

const HEADER_KEYS: readonly CatalogKey[] = [
  "exports.csv.day",
  "exports.csv.employeeCode",
  "exports.csv.employeeName",
  "exports.csv.site",
  "exports.csv.startLocal",
  "exports.csv.endLocal",
  "exports.csv.startUtc",
  "exports.csv.endUtc",
  "exports.csv.breakMinutes",
  "exports.csv.grossMinutes",
  "exports.csv.netMinutes",
  "exports.csv.netHours",
  "exports.csv.plannedMinutes",
  "exports.csv.plannedHours",
  "exports.csv.deviationMinutes",
  "exports.csv.deviationHours",
  "exports.csv.edited",
  "exports.csv.open",
];

/**
 * Spreadsheets run cells that start with `=`, `+`, `-` or `@` (and some
 * control or whitespace characters) as formulas. Prefixing an apostrophe
 * shows the text as typed. Only for free text (names, codes, sites): the
 * numbers we write ourselves must stay numbers.
 */
export function neutralizeSpreadsheetCell(value: string): string {
  return /^[\s\p{Cc}\p{Cf}=+\-@]/u.test(value) ? `'${value}` : value;
}

function quote(value: string): string {
  return /[";\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function text(value: string | null): string {
  return value === null ? "" : quote(neutralizeSpreadsheetCell(value));
}

/**
 * Whole minutes. New exports hold nothing else (ADR 020); the rounding, half away
 * from zero, is for exports stored before that: their file has to stay the same,
 * byte for byte.
 */
export function minutesOf(ms: number): number {
  const minutes = Math.sign(ms) * Math.round(Math.abs(ms) / 60_000);
  return minutes === 0 ? 0 : minutes;
}

/** Decimal hours with a comma and two decimals, from whole minutes: 90 -> "1,50". */
export function hoursOf(minutes: number): string {
  return (minutes / 60).toFixed(2).replace(".", ",");
}

/** `2026-10-25T02:30:00+01:00` -> `2026-10-25 02:30`. */
function localCell(iso: string | null): string {
  return iso === null ? "" : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

const minutesCell = (ms: number | null) => (ms === null ? "" : String(minutesOf(ms)));

function yesNo(value: boolean): string {
  return t(value ? "exports.csv.yes" : "exports.csv.no");
}

interface ModuleColumn {
  readonly module: ModuleId;
  readonly column: ExportColumn;
}

/** The module columns of this export, in registry order. */
function moduleColumns(content: ExportContent): ModuleColumn[] {
  const listed = new Set<string>(content.modules ?? []);
  return MODULES.filter((module) => listed.has(module.id)).flatMap((module) =>
    module.exportColumns.map((column) => ({ module: module.id, column })),
  );
}

function moduleCell(
  row: ExportRow,
  { module, column }: ModuleColumn,
  withDayTotals: boolean,
): string {
  const value = row.modules?.[module]?.[column.key] ?? null;
  if (value === null) return "";
  switch (column.kind) {
    case "text":
      return typeof value === "string" ? text(value) : "";
    case "boolean":
      return typeof value === "boolean" ? yesNo(value) : "";
    case "duration":
      return withDayTotals && typeof value === "number"
        ? hoursOf(minutesOf(value))
        : "";
    case "count":
      return withDayTotals && typeof value === "number" ? String(value) : "";
  }
}

function line(
  row: ExportRow,
  shift: (ExportShift & { correction_ids?: readonly string[] }) | null,
  withDayTotals: boolean,
  modules: readonly ModuleColumn[],
  withCorrectionIds: boolean,
): string {
  const planned = row.planned_ms === null ? null : minutesOf(row.planned_ms);
  const deviation = row.deviation_ms === null ? null : minutesOf(row.deviation_ms);
  const netMs = shift?.net_ms ?? null;
  const cells = [
    row.day,
    text(row.employee_code),
    text(row.employee_name),
    shift === null ? "" : text(shift.site_name),
    shift === null ? "" : localCell(shift.start_local),
    shift === null ? "" : localCell(shift.end_local),
    shift?.start_utc ?? "",
    shift?.end_utc ?? "",
    minutesCell(shift?.break_ms ?? null),
    minutesCell(shift?.gross_ms ?? null),
    minutesCell(netMs),
    netMs === null ? "" : hoursOf(minutesOf(netMs)),
    withDayTotals && planned !== null ? String(planned) : "",
    withDayTotals && planned !== null ? hoursOf(planned) : "",
    withDayTotals && deviation !== null ? String(deviation) : "",
    withDayTotals && deviation !== null ? hoursOf(deviation) : "",
    shift === null ? yesNo(row.edited) : yesNo(shift.edited),
    shift === null ? "" : yesNo(shift.open),
    ...modules.map((column) => moduleCell(row, column, withDayTotals)),
    ...(withCorrectionIds ? [text((shift?.correction_ids ?? []).join(", "))] : []),
  ];
  return cells.join(SEPARATOR);
}

export function serializeExportCsv(content: ExportContent): string {
  const modules = moduleColumns(content);
  const withCorrectionIds = content.format_version === "cloxa.export.v2";
  const header = [
    ...HEADER_KEYS.map((key) => t(key)),
    ...modules.map(({ column }) => t(column.header)),
    ...(withCorrectionIds ? [t("exports.csv.correctionIds")] : []),
  ];
  const lines = [header.map(quote).join(SEPARATOR)];
  for (const row of content.rows) {
    if (row.shifts.length === 0) {
      lines.push(line(row, null, true, modules, withCorrectionIds));
      continue;
    }
    row.shifts.forEach((shift, index) => {
      lines.push(line(row, shift, index === 0, modules, withCorrectionIds));
    });
  }
  return `${BOM}${lines.join(EOL)}${EOL}`;
}

const CORRECTION_HEADER_KEYS: readonly CatalogKey[] = [
  "exports.correctionsCsv.id",
  "exports.correctionsCsv.employeeCode",
  "exports.correctionsCsv.employeeName",
  "exports.correctionsCsv.kind",
  "exports.correctionsCsv.origin",
  "exports.correctionsCsv.requestedLocal",
  "exports.correctionsCsv.requestedUtc",
  "exports.correctionsCsv.requestedBy",
  "exports.correctionsCsv.requestedByRole",
  "exports.correctionsCsv.reason",
  "exports.correctionsCsv.decision",
  "exports.correctionsCsv.decidedLocal",
  "exports.correctionsCsv.decidedUtc",
  "exports.correctionsCsv.decidedBy",
  "exports.correctionsCsv.decidedByRole",
  "exports.correctionsCsv.decisionNote",
  "exports.correctionsCsv.originalId",
  "exports.correctionsCsv.originalType",
  "exports.correctionsCsv.originalLocal",
  "exports.correctionsCsv.originalUtc",
  "exports.correctionsCsv.originalSite",
  "exports.correctionsCsv.newId",
  "exports.correctionsCsv.newType",
  "exports.correctionsCsv.newLocal",
  "exports.correctionsCsv.newUtc",
  "exports.correctionsCsv.newSite",
];

const KIND_KEYS: Record<ExportCorrection["kind"], CatalogKey> = {
  add: "exports.correctionsCsv.kindAdd",
  adjust: "exports.correctionsCsv.kindAdjust",
  remove: "exports.correctionsCsv.kindRemove",
};
const ORIGIN_KEYS: Record<ExportCorrection["origin"], CatalogKey> = {
  employee: "exports.correctionsCsv.originEmployee",
  manager: "exports.correctionsCsv.originManager",
};
const DECISION_KEYS: Record<ExportCorrection["decision"], CatalogKey> = {
  approved: "exports.correctionsCsv.decisionApproved",
  rejected: "exports.correctionsCsv.decisionRejected",
};
const ROLE_KEYS: Record<
  NonNullable<ExportCorrection["requested_by"]["role"]>,
  CatalogKey
> = {
  owner: "exports.correctionsCsv.roleOwner",
  admin: "exports.correctionsCsv.roleAdmin",
  manager: "exports.correctionsCsv.roleManager",
  employee: "exports.correctionsCsv.roleEmployee",
};
const TYPE_KEYS: Record<ExportCorrectionEvent["type"], CatalogKey> = {
  clock_in: "exports.correctionsCsv.typeClockIn",
  clock_out: "exports.correctionsCsv.typeClockOut",
  break_start: "exports.correctionsCsv.typeBreakStart",
  break_end: "exports.correctionsCsv.typeBreakEnd",
  void: "exports.correctionsCsv.typeVoid",
};

function roleCell(role: ExportCorrection["requested_by"]["role"]): string {
  return role === null ? "" : text(t(ROLE_KEYS[role]));
}

/** The five cells of one side of a change: id, type, Brussels time, UTC time, site. */
function eventCells(event: ExportCorrectionEvent | null): string[] {
  if (event === null) return ["", "", "", "", ""];
  return [
    text(event.id),
    text(t(TYPE_KEYS[event.type])),
    text(localCell(event.occurred_local)),
    text(event.occurred_utc),
    text(event.site_name),
  ];
}

/**
 * The correction history of a v2 export, one line per changed event (a
 * correction without any change still gets one line). Every cell goes through
 * the formula guard, free text and numbers alike: nothing here is a number.
 * Order is the content's: employee, request time, id; then change order.
 */
export function serializeCorrectionsCsv(content: ExportContentV2): string {
  const lines = [CORRECTION_HEADER_KEYS.map((key) => quote(t(key))).join(SEPARATOR)];
  for (const correction of content.corrections) {
    const shared = [
      text(correction.id),
      text(correction.employee_code),
      text(correction.employee_name),
      text(t(KIND_KEYS[correction.kind])),
      text(t(ORIGIN_KEYS[correction.origin])),
      text(localCell(correction.requested_local)),
      text(correction.requested_utc),
      text(correction.requested_by.name),
      roleCell(correction.requested_by.role),
      text(correction.reason),
      text(t(DECISION_KEYS[correction.decision])),
      text(localCell(correction.decided_local)),
      text(correction.decided_utc),
      text(correction.decided_by.name),
      roleCell(correction.decided_by.role),
      text(correction.decision_note),
    ];
    const changes =
      correction.changes.length === 0
        ? [{ original: null, new: null }]
        : correction.changes;
    for (const change of changes) {
      lines.push(
        [...shared, ...eventCells(change.original), ...eventCells(change.new)].join(
          SEPARATOR,
        ),
      );
    }
  }
  return `${BOM}${lines.join(EOL)}${EOL}`;
}
