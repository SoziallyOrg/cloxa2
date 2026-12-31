/**
 * Pattern (`@cloxa/db`'s `SchedulePattern`, the RPC/DB shape) <-> form state
 * conversion. Pure so it's unit-testable without a DOM.
 */
import type { SchedulePattern } from "@cloxa/db";

import {
  EMPTY_SCHEDULE_FORM_STATE,
  SCHEDULE_DAY_KEYS,
  type ScheduleDayKey,
  type ScheduleFormBlock,
  type ScheduleFormState,
} from "./types";

/**
 * The DB allows `"24:00"` as a block's `end` (a block that ends exactly at
 * midnight without continuing into the next day). `<input type="time">`
 * can't represent that, so the editor shows it as `"00:00"` — the same
 * instant the server computes for an overnight block anyway. Round-tripping
 * this through the editor and saving again turns it into a genuine
 * "continues past midnight" block instead, which is a harmless, equivalent
 * change (see `private.schedule_for` in the schedules migration).
 */
function blockToFormBlock(block: { start: string; end: string }): ScheduleFormBlock {
  return { start: block.start, end: block.end === "24:00" ? "00:00" : block.end };
}

/** Builds the editor's initial state from a stored pattern (or none yet). */
export function patternToFormState(
  pattern: SchedulePattern | null | undefined,
): ScheduleFormState {
  if (!pattern) return EMPTY_SCHEDULE_FORM_STATE;
  const state: Record<ScheduleDayKey, ScheduleFormBlock[]> = {
    mon: [],
    tue: [],
    wed: [],
    thu: [],
    fri: [],
    sat: [],
    sun: [],
  };
  for (const day of SCHEDULE_DAY_KEYS) {
    const blocks = pattern[day];
    if (blocks) state[day] = blocks.map(blockToFormBlock);
  }
  return state;
}

const MAX_EXCEPTIONS = 100;
const MAX_PATTERN_BYTES = 16_384;

function patternBytes(pattern: unknown): number {
  return new TextEncoder().encode(JSON.stringify(pattern)).length;
}

export interface FormStateToPatternOptions {
  /** Exceptions (one-day changes) of the version the editor started from. */
  readonly baseExceptions?: SchedulePattern["exceptions"];
  /** The new version's start date: older exceptions can no longer apply. */
  readonly validFrom?: string;
}

/**
 * Builds the RPC input from the editor's state. Days without blocks are
 * omitted (an empty array is valid too, but omitting keeps the stored
 * pattern minimal). The editor doesn't edit exceptions, but it must not drop
 * them: those dated on or after `validFrom` are carried over, older ones are
 * pruned (and, if the caps would still be exceeded, the oldest go first).
 */
export function formStateToPattern(
  form: ScheduleFormState,
  options: FormStateToPatternOptions = {},
): SchedulePattern {
  const pattern: Record<string, unknown> = {};
  for (const day of SCHEDULE_DAY_KEYS) {
    const blocks = form[day];
    if (blocks.length > 0) pattern[day] = blocks.map((block) => ({ ...block }));
  }

  const { baseExceptions, validFrom } = options;
  const kept = (baseExceptions ?? [])
    .filter((item) => validFrom === undefined || item.date >= validFrom)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((item) => ({ date: item.date, blocks: item.blocks.map((b) => ({ ...b })) }));
  while (kept.length > MAX_EXCEPTIONS) kept.shift();
  while (
    kept.length > 0 &&
    patternBytes({ ...pattern, exceptions: kept }) > MAX_PATTERN_BYTES
  ) {
    kept.shift();
  }
  if (kept.length > 0) pattern.exceptions = kept;
  return pattern as SchedulePattern;
}
