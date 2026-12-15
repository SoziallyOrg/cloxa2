/**
 * The team week view (`/manage/week`) and the person page's 14-day paging.
 * Pure: day keys are Brussels calendar days (`YYYY-MM-DD`), so DST never
 * shifts a day. Everything here is a factual tally of what was registered
 * next to what was planned, never a judgement or a pay figure.
 */
import {
  brusselsDayKey,
  deriveShifts,
  deviationFromSchedule,
  effectiveEvents,
  type ClockEvent,
} from "@cloxa/domain";

import { workedMs } from "@/components/clock/week-total";
import { addDays } from "@/lib/corrections/days";
import { plannedEndForClosedShift } from "@/lib/schedule/open-shift";

import { isLongShift } from "./attention";

const DAY_MS = 24 * 3600 * 1000;

/** Days per page on the person page. */
export const PERSON_PAGE_DAYS = 14;

/** A planned block as instants. */
export interface PlannedSpan {
  readonly start: number;
  readonly end: number;
}

// Calendar arithmetic ---------------------------------------------------------

function utcDate(key: string): Date {
  const [y = 0, m = 1, d = 1] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** ISO weekday of a day key: Monday 1 .. Sunday 7. */
function isoWeekday(key: string): number {
  return utcDate(key).getUTCDay() || 7;
}

/** The Monday (day key) of the week containing `key`. */
export function mondayOf(key: string): string {
  return addDays(key, -(isoWeekday(key) - 1));
}

/** ISO week label of a Monday key: `2026-W50`. */
export function weekParam(mondayKey: string): string {
  // The ISO year and week number belong to the week's Thursday.
  const thursday = addDays(mondayKey, 3);
  const year = Number(thursday.slice(0, 4));
  const jan1 = `${year}-01-01`;
  const dayOfYear = Math.round(
    (utcDate(thursday).getTime() - utcDate(jan1).getTime()) / DAY_MS,
  );
  const week = Math.floor(dayOfYear / 7) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** ISO week number (1..53) of a Monday key. */
export function weekNumber(mondayKey: string): number {
  return Number(weekParam(mondayKey).slice(-2));
}

const WEEK_PATTERN = /^(\d{4})-W(\d{2})$/;

/** The Monday of `?week=YYYY-Www`, or `null` when it is no real ISO week. */
export function mondayOfWeekParam(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = WEEK_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) return null;
  // 4 January is always in week 1.
  const week1Monday = mondayOf(`${year}-01-04`);
  const monday = addDays(week1Monday, (week - 1) * 7);
  // Week 53 of a year that has only 52 rolls over: refuse it.
  return weekParam(monday) === value ? monday : null;
}

/** The seven day keys of the week starting on `mondayKey`. */
export function weekDays(mondayKey: string): string[] {
  return Array.from({ length: 7 }, (_, offset) => addDays(mondayKey, offset));
}

/** The day `years` years before `key` (29 February falls back to 28 February). */
function yearsBefore(key: string, years: number): string {
  const [y = 0, m = 1, d = 1] = key.split("-").map(Number);
  const shifted = new Date(Date.UTC(y - years, m - 1, d));
  // A 29 February that does not exist rolled over to 1 March: step back.
  return shifted.getUTCMonth() !== m - 1
    ? addDays(shifted.toISOString().slice(0, 10), -1)
    : shifted.toISOString().slice(0, 10);
}

/** The oldest day the app looks back to: the retention horizon (records are gone before it). */
export function retentionHorizon(todayKey: string, retentionYears: number): string {
  return yearsBefore(todayKey, retentionYears);
}

/**
 * The week to show: the requested one when it is a real ISO week between the
 * retention horizon and the current week, else the current week.
 */
export function resolveWeek(
  value: unknown,
  todayKey: string,
  retentionYears: number,
): string {
  const current = mondayOf(todayKey);
  const requested = mondayOfWeekParam(Array.isArray(value) ? value[0] : value);
  if (requested === null) return current;
  if (requested > current) return current;
  // A week is shown while its last day is still inside the horizon.
  return addDays(requested, 6) < retentionHorizon(todayKey, retentionYears)
    ? current
    : requested;
}

/** Previous and next week (Monday keys); `null` where the bounds stop paging. */
export function adjacentWeeks(
  mondayKey: string,
  todayKey: string,
  retentionYears: number,
): { previous: string | null; next: string | null } {
  const previous = addDays(mondayKey, -7);
  const next = addDays(mondayKey, 7);
  return {
    previous:
      addDays(previous, 6) < retentionHorizon(todayKey, retentionYears)
        ? null
        : previous,
    next: next > mondayOf(todayKey) ? null : next,
  };
}

/**
 * Person page: `?tot=YYYY-MM-DD` is the last day of the 14 shown. Anything
 * invalid, in the future or too old gives today; older than the horizon
 * stops at the first page that still shows a retained day.
 */
export function resolvePageEnd(
  value: unknown,
  todayKey: string,
  retentionYears: number,
): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return todayKey;
  if (
    Number.isNaN(utcDate(raw).getTime()) ||
    utcDate(raw).toISOString().slice(0, 10) !== raw
  ) {
    return todayKey;
  }
  if (raw > todayKey) return todayKey;
  return raw < retentionHorizon(todayKey, retentionYears) ? todayKey : raw;
}

/** First and last day (inclusive) of the 14 days that end on `endKey`. */
export function pageRange(endKey: string): { from: string; to: string } {
  return { from: addDays(endKey, -(PERSON_PAGE_DAYS - 1)), to: endKey };
}

/** The pages before and after; `null` when there is none. */
export function adjacentPages(
  endKey: string,
  todayKey: string,
  retentionYears: number,
): { older: string | null; newer: string | null } {
  const older = addDays(endKey, -PERSON_PAGE_DAYS);
  const newer = addDays(endKey, PERSON_PAGE_DAYS);
  return {
    // Something from the older page must still be inside the horizon.
    older: older < retentionHorizon(todayKey, retentionYears) ? null : older,
    newer: endKey >= todayKey ? null : newer > todayKey ? todayKey : newer,
  };
}

/**
 * Whether a manager's correction can still be made for `dayKey`: inside the
 * correction window (today back to `oldestCorrectableDay`) and, for someone
 * who left, not after the last working day. Display only; the database decides.
 */
export function isCorrectableDay(
  dayKey: string,
  todayKey: string,
  oldestCorrectableDay: string,
  leftAt: string | null,
): boolean {
  if (dayKey < oldestCorrectableDay || dayKey > todayKey) return false;
  return leftAt === null || dayKey <= leftAt;
}

// Cells -----------------------------------------------------------------------

export interface WeekCell {
  /** `YYYY-MM-DD`, Brussels. */
  readonly key: string;
  /** Net worked time of the day's finished shifts (plus today's running one). */
  readonly workedMs: number;
  /** Planned time of the blocks that start on this day. */
  readonly plannedMs: number;
  /** Worked minus planned, only for a finished past day with either; else `null`. */
  readonly deltaMs: number | null;
  /** A correction touched a shift of this day. */
  readonly edited: boolean;
  /** A shift that started this day has no clock-out yet. */
  readonly open: boolean;
  /** A finished shift looks long (more than 12 h, or well past the planned end) and was not corrected. */
  readonly long: boolean;
  /** Planned on a past day, nothing registered. */
  readonly missing: boolean;
}

export interface WeekCellsInput {
  /** The Brussels day keys to compute (a week). */
  readonly days: readonly string[];
  /** One person's events (any order), covering the days. */
  readonly events: readonly ClockEvent[];
  /** One person's planned blocks covering the days (and the evening before). */
  readonly blocks: readonly PlannedSpan[];
  readonly now: number;
}

/** One person's seven cells. */
export function weekCells({ days, events, blocks, now }: WeekCellsInput): WeekCell[] {
  const today = brusselsDayKey(now);
  const shifts = deriveShifts(effectiveEvents(events));
  return days.map((key) => {
    const dayShifts = shifts.filter((shift) => brusselsDayKey(shift.start) === key);
    const dayBlocks = blocks.filter((block) => brusselsDayKey(block.start) === key);
    const closed = dayShifts.filter((shift) => !shift.open);
    const open = dayShifts.some((shift) => shift.open);
    const plannedMs = dayBlocks.reduce(
      (sum, block) => sum + (block.end - block.start),
      0,
    );
    // An open shift only counts as running time today; left open on an
    // earlier day it has no honest total.
    const runningMs = dayShifts
      .filter((shift) => shift.open && key === today)
      .reduce((sum, shift) => sum + workedMs(shift, now), 0);
    const worked = closed.reduce((sum, shift) => sum + shift.netMs, 0) + runningMs;
    const past = key < today;
    const showDelta = past && !open && (plannedMs > 0 || worked > 0);
    return {
      key,
      workedMs: worked,
      plannedMs,
      deltaMs: showDelta ? deviationFromSchedule(closed, dayBlocks).deltaMs : null,
      edited: dayShifts.some((shift) => shift.edited),
      open,
      long: closed.some(
        (shift) =>
          !shift.edited &&
          shift.end !== null &&
          isLongShift(
            shift.netMs,
            shift.end,
            plannedEndForClosedShift(shift.start, blocks),
          ),
      ),
      missing: past && plannedMs > 0 && dayShifts.length === 0,
    };
  });
}

/** Week totals of one person's cells. */
export function weekTotals(cells: readonly WeekCell[]): {
  workedMs: number;
  plannedMs: number;
} {
  return {
    workedMs: cells.reduce((sum, cell) => sum + cell.workedMs, 0),
    plannedMs: cells.reduce((sum, cell) => sum + cell.plannedMs, 0),
  };
}

/** `?toon=` on Week: only people with a day that has this mark. */
export const WEEK_SHOWS = ["open", "missing", "edited", "long"] as const;
export type WeekShow = (typeof WEEK_SHOWS)[number];

/** Whether any of a person's days carries the mark (the cell flags already exist). */
export function hasWeekMark(
  cells: readonly WeekCell[],
  show: WeekShow | null,
): boolean {
  return show === null || cells.some((cell) => cell[show]);
}
