/**
 * Which planned blocks belong to a shift that is open right now. A night
 * shift started at 21:30 belongs to yesterday's block (21:30–06:00), not to
 * anything planned "today". A split day (08:00–12:00 + 12:30–16:30) worked in
 * one go belongs to both blocks, so it ends at 16:30, not 12:00. Pure:
 * instants in, instants out.
 */
import { brusselsDayKey } from "@cloxa/domain";

export interface Block {
  readonly start: number;
  readonly end: number;
}

// People clock in a bit early; a block that starts within this margin after
// the actual start still counts as theirs.
const EARLY_START_TOLERANCE_MS = 4 * 3600 * 1000;
// A later block on the same day continues the shift when the pause before it
// is at most this long (a lunch break, a split service), not a second shift.
const MAX_CHAINED_GAP_MS = 3 * 3600 * 1000;

const matches = (startedAt: number, block: Block) =>
  block.end > startedAt && block.start - EARLY_START_TOLERANCE_MS <= startedAt;

/**
 * The block running at `startedAt` (or starting shortly after it), plus the
 * later blocks of that Brussels day that follow it with a short gap.
 */
export function blocksForOpenShift<T extends Block>(
  startedAt: number,
  blocks: readonly T[],
): T[] {
  const sorted = [...blocks].sort((a, b) => a.start - b.start);
  const firstIndex = sorted.findIndex((block) => matches(startedAt, block));
  const first = sorted[firstIndex];
  if (first === undefined) return [];

  // Chained by the day the first block starts on: a night block never pulls in
  // the next morning's block, however short the gap.
  const day = brusselsDayKey(first.start);
  const chain: T[] = [first];
  let chainEnd = first.end;
  for (const block of sorted.slice(firstIndex + 1)) {
    if (brusselsDayKey(block.start) !== day) break;
    if (block.start - chainEnd > MAX_CHAINED_GAP_MS) break;
    chain.push(block);
    chainEnd = Math.max(chainEnd, block.end);
  }
  return chain;
}

/** When the open shift was supposed to end, or `null` without a schedule. */
export function plannedEndForOpenShift(
  startedAt: number,
  blocks: readonly Block[],
): number | null {
  const matching = blocksForOpenShift(startedAt, blocks);
  return matching.length === 0 ? null : Math.max(...matching.map((block) => block.end));
}

/**
 * When a closed shift was planned to end: the last block of the plan day it
 * started in (from the block it started in on). A split day (08:00–12:00
 * and 13:00–17:00) worked in one go is planned until 17:00, not 12:00; the
 * next day's block does not count. `null` without a schedule.
 */
export function plannedEndForClosedShift(
  startedAt: number,
  blocks: readonly Block[],
): number | null {
  const matching = blocksForOpenShift(startedAt, blocks);
  if (matching.length === 0) return null;
  const first = Math.min(...matching.map((block) => block.start));
  const planDay = brusselsDayKey(first);
  return Math.max(
    ...blocks
      .filter(
        (block) => block.start >= first && brusselsDayKey(block.start) === planDay,
      )
      .map((block) => block.end),
  );
}
