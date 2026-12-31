/**
 * Which schedule version the editor starts from, and how the history is
 * grouped. Pure (day keys are Brussels-local `YYYY-MM-DD` strings, which sort
 * lexicographically) so it is unit-testable without a DOM or a database.
 *
 * Two versions can share a `valid_from` date: the higher `version` wins and
 * the lower one is shown as "vervangen" (replaced). It never applies.
 *
 * One-day changes (`day_change`, see `day-override.ts`) are versions too, but no
 * weekly schedule: `weeklyVersions` takes them out before anything here.
 */
import type { SchedulePattern } from "@cloxa/db";

export interface ScheduleVersionLike {
  readonly valid_from: string;
  readonly version: number;
}

/** The weekly schedules among a person's versions. */
export function weeklyVersions<T extends { readonly day_change: boolean }>(
  rows: readonly T[],
): T[] {
  return rows.filter((row) => !row.day_change);
}

/** The days with their own arrangement, from `versions` and the exceptions of `base`; sorted. */
export function daysWithChange(
  versions: readonly { readonly valid_from: string; readonly day_change: boolean }[],
  baseExceptions: SchedulePattern["exceptions"],
): string[] {
  return [
    ...new Set([
      ...versions.filter((row) => row.day_change).map((row) => row.valid_from),
      ...(baseExceptions ?? []).map((item) => item.date),
    ]),
  ].sort();
}

/** The first weekly schedule that starts after `date`: from there it counts, not the one saved now. */
export function nextWeeklyStart(
  weeklyStarts: readonly string[],
  date: string,
): string | null {
  return weeklyStarts.filter((start) => start > date).sort()[0] ?? null;
}

export type ScheduleVersionStatus = "planned" | "current" | "previous" | "replaced";

export type ClassifiedScheduleVersion<T extends ScheduleVersionLike> = T & {
  readonly status: ScheduleVersionStatus;
};

function newestFirst(a: ScheduleVersionLike, b: ScheduleVersionLike): number {
  if (a.valid_from !== b.valid_from) return a.valid_from < b.valid_from ? 1 : -1;
  return b.version - a.version;
}

/** Newest first. Order within the result follows `valid_from` desc, `version` desc. */
export function classifyScheduleVersions<T extends ScheduleVersionLike>(
  rows: readonly T[],
  todayKey: string,
): ClassifiedScheduleVersion<T>[] {
  const sorted = [...rows].sort(newestFirst);
  let currentTaken = false;
  let previousDate: string | null = null;
  return sorted.map((row) => {
    // Sorted version-desc inside a date: a repeated date is a replaced version.
    if (previousDate === row.valid_from) return { ...row, status: "replaced" as const };
    previousDate = row.valid_from;
    if (row.valid_from > todayKey) return { ...row, status: "planned" as const };
    if (!currentTaken) {
      currentTaken = true;
      return { ...row, status: "current" as const };
    }
    return { ...row, status: "previous" as const };
  });
}

export interface EditorBase<T extends ScheduleVersionLike> {
  /** The version the form is prefilled from; `null` when none exists yet. */
  readonly base: T | null;
  /** Start date of the newest planned version, when one exists. */
  readonly plannedFrom: string | null;
  readonly defaultValidFrom: string;
}

/**
 * When the newest version starts after today, edit that one (so saving never
 * silently overwrites a planned roster) and default to its date. Otherwise
 * start from the version in force and default to `fallbackValidFrom`.
 */
export function pickEditorBase<T extends ScheduleVersionLike>(
  rows: readonly T[],
  todayKey: string,
  fallbackValidFrom: string,
): EditorBase<T> {
  const classified = classifyScheduleVersions(rows, todayKey);
  const planned = classified.find((row) => row.status === "planned");
  if (planned) {
    return {
      base: planned,
      plannedFrom: planned.valid_from,
      defaultValidFrom: planned.valid_from,
    };
  }
  const current = classified.find((row) => row.status === "current") ?? null;
  return { base: current, plannedFrom: null, defaultValidFrom: fallbackValidFrom };
}
