/**
 * Calendar weeks (Monday-Sunday): their days and how they are written. Pure
 * date-key math, like `lead-time.ts`.
 */
import { t } from "@cloxa/i18n";

function toUtcDate(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00Z`);
}

function toDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(dayKey: string, days: number): string {
  const date = toUtcDate(dayKey);
  date.setUTCDate(date.getUTCDate() + days);
  return toDayKey(date);
}

/** Monday on or before `dayKey` (Monday = 1, ..., Sunday = 7 for the math). */
export function mondayOfWeek(dayKey: string): string {
  const isoDay = toUtcDate(dayKey).getUTCDay() || 7;
  return addDays(dayKey, 1 - isoDay);
}

/**
 * Uren on the week that holds `dayKey` (`/app/uren?week=<monday>`): where a
 * question about an older day goes back to. Anything that isn't a real day
 * gives the current week.
 */
export function hoursWeekHref(dayKey: string | null): string {
  if (dayKey === null) return "/app/uren";
  const parsed = Date.parse(`${dayKey}T00:00:00Z`);
  if (Number.isNaN(parsed) || toDayKey(new Date(parsed)) !== dayKey) {
    return "/app/uren";
  }
  return `/app/uren?week=${mondayOfWeek(dayKey)}`;
}

const DAY_PARTS = new Intl.DateTimeFormat("nl-BE", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

function dayParts(dayKey: string): Record<"day" | "month" | "year", string> {
  const parts = Object.fromEntries(
    DAY_PARTS.formatToParts(toUtcDate(dayKey)).map((part) => [part.type, part.value]),
  );
  return {
    day: parts["day"] ?? "",
    month: (parts["month"] ?? "").replace(".", ""),
    year: parts["year"] ?? "",
  };
}

/** The week from `mondayKey`, e.g. "14 – 20 dec". */
export function weekRangeLabel(mondayKey: string, todayKey: string): string {
  return dayRangeLabel(mondayKey, addDays(mondayKey, 6), todayKey);
}

/**
 * First and last day in as few words as it takes: "14 – 20 dec",
 * "28 sep – 4 okt", and with the year only when it is not this year's.
 */
export function dayRangeLabel(
  fromKey: string,
  toKey: string,
  todayKey: string,
): string {
  const first = dayParts(fromKey);
  const last = dayParts(toKey);
  const thisYear = todayKey.slice(0, 4);
  const withYear = first.year !== thisYear || last.year !== thisYear;
  const from = [
    first.day,
    first.month === last.month ? null : first.month,
    first.year === last.year ? null : first.year,
  ];
  const to = [last.day, last.month, withYear ? last.year : null];
  return t("hours.weekRange", {
    from: from.filter(Boolean).join(" "),
    to: to.filter(Boolean).join(" "),
  });
}

export interface WeekRange {
  readonly from: string;
  readonly to: string;
}

/** The Monday-Sunday week containing `todayKey`. */
export function thisWeekRange(todayKey: string): WeekRange {
  const monday = mondayOfWeek(todayKey);
  return { from: monday, to: addDays(monday, 6) };
}

/** The Monday-Sunday week right after `todayKey`'s week. */
export function nextWeekRange(todayKey: string): WeekRange {
  const monday = addDays(mondayOfWeek(todayKey), 7);
  return { from: monday, to: addDays(monday, 6) };
}

/**
 * Weeks of the plan an employee sees, this one included. A variable part-time
 * schedule must be known 7 working days ahead: with two weeks a Monday would only
 * appear the Monday before.
 */
export const WEEKS_AHEAD = 4;

/** This week and the ones after it, Monday to Sunday. */
export function upcomingWeeks(todayKey: string): WeekRange[] {
  const monday = mondayOfWeek(todayKey);
  return Array.from({ length: WEEKS_AHEAD }, (_, week) => ({
    from: addDays(monday, 7 * week),
    to: addDays(monday, 7 * week + 6),
  }));
}

/**
 * The day ranges Uren reads the plan for: the coming weeks ("Mijn rooster"), and
 * the viewed week when that is an older one. Two reads that never overlap: one
 * range from an old week to the last one would pass the 92 days the database
 * allows.
 */
export function planRanges(mondayKey: string, todayKey: string): WeekRange[] {
  const weeks = upcomingWeeks(todayKey);
  const upcoming = { from: weeks[0]!.from, to: weeks.at(-1)!.to };
  const viewed = { from: mondayKey, to: addDays(mondayKey, 6) };
  return viewed.from >= upcoming.from && viewed.to <= upcoming.to
    ? [upcoming]
    : [viewed, upcoming];
}
