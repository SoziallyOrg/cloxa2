/**
 * The schedule of the whole team for a few weeks, to print or to open in Excel. Pure:
 * the choices in the address, the table and the file. The reading is in
 * `team-plan-load.ts`.
 */
import { statuteValues } from "@cloxa/db";
import { formatBrusselsDate, formatBrusselsTime, t } from "@cloxa/i18n";

import { addDays } from "@/lib/corrections/days";
import { hoursOf, neutralizeSpreadsheetCell } from "@/lib/exports/csv";
import type { ListSpec, ListValues } from "@/lib/list/filter-state";

import type { PlannedRow } from "./batch";
import { mondayOfWeek, type WeekRange } from "./week-range";

export const TEAM_PLAN_PATH = "/manage/meer/exports/rooster";

export const TEAM_PLAN_SPEC = {
  /** More than the one week that is the default. */
  weken: { kind: "enum", values: ["2", "4"] },
  site: { kind: "id" },
  persoon: { kind: "id" },
  statuut: {
    kind: "enum",
    values: statuteValues,
  },
  /** Also the people without any planned work. */
  toon: { kind: "enum", values: ["iedereen"] },
  totaal: { kind: "enum", values: ["nee"] },
} as const satisfies ListSpec;

export const TEAM_PLAN_FILTER_KEYS = [
  "weken",
  "site",
  "persoon",
  "statuut",
  "toon",
  "totaal",
] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** Far enough back for the records, and a year ahead. */
const MAX_WEEKS_AWAY = 6 * 53;

/** The first week shown: the Monday of `?vanaf=`, else of this week. */
export function firstMonday(raw: string | undefined, todayKey: string): string {
  const current = mondayOfWeek(todayKey);
  if (raw === undefined || !DAY.test(raw) || Number.isNaN(Date.parse(raw))) {
    return current;
  }
  const monday = mondayOfWeek(raw);
  const weeks = Math.abs(Date.parse(monday) - Date.parse(current)) / (7 * DAY_MS);
  return weeks > MAX_WEEKS_AWAY ? current : monday;
}

export function planWeeks(monday: string, values: ListValues): WeekRange[] {
  return Array.from({ length: Number(values.weken ?? "1") }, (_, week) => ({
    from: addDays(monday, week * 7),
    to: addDays(monday, week * 7 + 6),
  }));
}

export interface PlanPerson {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly sites: readonly string[];
  readonly rows: readonly PlannedRow[];
}

const minutesOf = (row: PlannedRow) =>
  (Date.parse(row.end_at) - Date.parse(row.start_at)) / 60_000;

/** One person's week: the hours of each day, and the total. */
export function weekOf(person: PlanPerson, week: WeekRange) {
  const days = Array.from({ length: 7 }, (_, offset) => {
    const key = addDays(week.from, offset);
    return {
      key,
      blocks: person.rows
        .filter((row) => row.day === key)
        .map(
          (row) =>
            `${formatBrusselsTime(new Date(row.start_at))}–${formatBrusselsTime(new Date(row.end_at))}`,
        ),
    };
  });
  const minutes = person.rows
    .filter((row) => row.day >= week.from && row.day <= week.to)
    .reduce((total, row) => total + minutesOf(row), 0);
  return { days, minutes };
}

const quote = (value: string) =>
  /[";\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
const text = (value: string | null) =>
  value === null ? "" : quote(neutralizeSpreadsheetCell(value));

/**
 * For Belgian Excel, like the hours (`lib/exports/csv.ts`): one line per planned block,
 * so it can be sorted and filtered by person, location or day.
 */
export function teamPlanCsv(people: readonly PlanPerson[]): string {
  const header = [
    t("teamPlan.csvName"),
    t("teamPlan.csvCode"),
    t("teamPlan.csvSites"),
    t("teamPlan.csvDay"),
    t("teamPlan.csvFrom"),
    t("teamPlan.csvTo"),
    t("teamPlan.csvHours"),
  ];
  const lines = people.flatMap((person) =>
    person.rows.map((row) =>
      [
        text(person.name),
        text(person.code),
        text(person.sites.join(", ")),
        row.day,
        formatBrusselsTime(new Date(row.start_at)),
        formatBrusselsTime(new Date(row.end_at)),
        hoursOf(minutesOf(row)),
      ].join(";"),
    ),
  );
  return `\uFEFF${[header.map(quote).join(";"), ...lines].join("\r\n")}\r\n`;
}

/** "28 december 2026 tot en met 3 januari 2027". */
export function planPeriod(weeks: readonly WeekRange[]): string {
  const date = (key: string) => formatBrusselsDate(new Date(`${key}T12:00:00Z`));
  return t("exports.period", {
    from: date(weeks[0]!.from),
    to: date(weeks.at(-1)!.to),
  });
}
