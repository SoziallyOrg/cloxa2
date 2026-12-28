/**
 * One-day change ("vrij" or other hours) without a new table: an appended
 * schedule version marked `day_change`, with `{ date, blocks }` as its only
 * exception. It counts for that day alone (`private.schedule_for`): the weekly
 * versions around it keep counting from their own start dates. The weekly
 * pattern in force is copied along so that the row reads complete on its own.
 * No reason is stored. Pure, so it is unit-testable without a database.
 */
import type { SchedulePattern } from "@cloxa/db";

import { validateDayBlocks, type ScheduleBlockErrorCode } from "./validate";

export interface DayOverrideVersion {
  readonly valid_from: string;
  readonly version: number;
  readonly pattern: SchedulePattern;
  /** Only the day `valid_from`, not a weekly schedule. */
  readonly day_change: boolean;
}

export interface DayOverrideBlock {
  readonly start: string;
  readonly end: string;
}

export type DayOverrideResult =
  | { readonly ok: true; readonly validFrom: string; readonly pattern: SchedulePattern }
  | { readonly ok: false; readonly error: ScheduleBlockErrorCode };

/** The weekly version in force on `date`: latest start on or before it, highest version. */
export function versionInForce<T extends DayOverrideVersion>(
  versions: readonly T[],
  date: string,
): T | null {
  let best: T | null = null;
  for (const candidate of versions) {
    if (candidate.day_change || candidate.valid_from > date) continue;
    if (
      !best ||
      candidate.valid_from > best.valid_from ||
      (candidate.valid_from === best.valid_from && candidate.version > best.version)
    ) {
      best = candidate;
    }
  }
  return best;
}

/** `blocks` empty means the day is off. */
export function buildDayOverride(
  versions: readonly DayOverrideVersion[],
  date: string,
  blocks: readonly DayOverrideBlock[],
): DayOverrideResult {
  const error = validateDayBlocks(blocks);
  if (error) return { ok: false, error };

  const weekly = { ...versionInForce(versions, date)?.pattern };
  delete weekly.exceptions;
  return {
    ok: true,
    validFrom: date,
    pattern: {
      ...weekly,
      exceptions: [
        { date, blocks: blocks.map((b) => ({ start: b.start, end: b.end })) },
      ],
    } as SchedulePattern,
  };
}
