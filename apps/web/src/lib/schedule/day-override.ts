/**
 * One-day change ("vrij" or other hours) without a new table: an appended
 * schedule version that starts on that day, keeps the weekly pattern of the
 * version in force and adds `{ date, blocks }` to its exceptions
 * (`private.schedule_for` already honours them). No reason is stored. A later
 * planned version still takes over from its own start date, as before.
 * Pure, so it is unit-testable without a database.
 */
import type { SchedulePattern } from "@cloxa/db";

import { validateDayBlocks, type ScheduleBlockErrorCode } from "./validate";

const MAX_EXCEPTIONS = 100;
const MAX_PATTERN_BYTES = 16_384;

export interface DayOverrideVersion {
  readonly valid_from: string;
  readonly version: number;
  readonly pattern: SchedulePattern;
}

export interface DayOverrideBlock {
  readonly start: string;
  readonly end: string;
}

export type DayOverrideResult =
  | { readonly ok: true; readonly validFrom: string; readonly pattern: SchedulePattern }
  | { readonly ok: false; readonly error: ScheduleBlockErrorCode };

/** The version in force on `date`: latest start on or before it, highest version. */
export function versionInForce<T extends DayOverrideVersion>(
  versions: readonly T[],
  date: string,
): T | null {
  let best: T | null = null;
  for (const candidate of versions) {
    if (candidate.valid_from > date) continue;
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

function patternBytes(pattern: unknown): number {
  return new TextEncoder().encode(JSON.stringify(pattern)).length;
}

/**
 * `blocks` empty means the day is off. Exceptions before `date` are pruned
 * (the new version starts at `date`); when the caps would still be exceeded
 * the oldest other exceptions go first, never the new one.
 */
export function buildDayOverride(
  versions: readonly DayOverrideVersion[],
  date: string,
  blocks: readonly DayOverrideBlock[],
): DayOverrideResult {
  const error = validateDayBlocks(blocks);
  if (error) return { ok: false, error };

  const { exceptions: baseExceptions, ...weekly } =
    versionInForce(versions, date)?.pattern ?? ({} as SchedulePattern);
  const others = (baseExceptions ?? [])
    .filter((item) => item.date >= date && item.date !== date)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((item) => ({ date: item.date, blocks: item.blocks.map((b) => ({ ...b })) }));
  const added = { date, blocks: blocks.map((b) => ({ start: b.start, end: b.end })) };

  const build = () =>
    [...others, added].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  while (others.length + 1 > MAX_EXCEPTIONS) others.shift();
  while (
    others.length > 0 &&
    patternBytes({ ...weekly, exceptions: build() }) > MAX_PATTERN_BYTES
  ) {
    others.shift();
  }

  return {
    ok: true,
    validFrom: date,
    pattern: { ...weekly, exceptions: build() } as SchedulePattern,
  };
}
