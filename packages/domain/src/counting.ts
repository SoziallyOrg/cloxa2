/**
 * How hours are counted, once for every screen, counter and export (ADR 020).
 *
 * 1. A clock time counts as the minute that is shown: 08:00:40 is 08:00. A
 *    duration is the difference of two such minutes, so anybody can work a
 *    total out again from the times on the screen.
 * 2. A shift that is still open counts up to now, without breaks, and stands
 *    still during a break.
 * 3. A shift open for longer than a shift can be is a forgotten stop: it counts
 *    for nothing until somebody gives the real end.
 * 4. A shift belongs to the Brussels day it started on, night shifts too.
 */
import { brusselsDayKey } from "./brussels-day-key";
import type { Shift } from "./shifts";

const MINUTE_MS = 60_000;

/** An open shift older than this is a forgotten clock-out, not a night shift. */
export const LONG_OPEN_SHIFT_MS = 16 * 3600 * 1000;

/** From one clock time to another as they are shown, in whole minutes; never negative. */
export function clockSpanMs(start: number, end: number): number {
  const minutes = Math.floor(end / MINUTE_MS) - Math.floor(start / MINUTE_MS);
  return Math.max(0, minutes) * MINUTE_MS;
}

/** Open since `start`, for longer than a shift can be. */
export function isForgottenStart(start: number, now: number): boolean {
  return now - start > LONG_OPEN_SHIFT_MS;
}

/** Still open, for longer than a shift can be: a stop was forgotten. */
export function isForgottenShift(
  shift: Pick<Shift, "start" | "open">,
  now: number,
): boolean {
  return shift.open && isForgottenStart(shift.start, now);
}

/** Net worked time of one shift, for a live screen. */
export function workedMs(shift: Shift, now: number): number {
  if (!shift.open) return shift.netMs;
  if (isForgottenShift(shift, now)) return 0;
  let paused = 0;
  let until = now;
  for (const pause of shift.breaks) {
    if (pause.end === null) until = pause.start;
    else paused += clockSpanMs(pause.start, pause.end);
  }
  return Math.max(0, clockSpanMs(shift.start, until) - paused);
}

/** Net worked time of one shift for a record (an export): nothing before the stop. */
export function recordedMs(shift: Shift): number {
  return shift.open ? 0 : shift.netMs;
}

/** The shifts that count as today: started today, or a night shift still going on. */
export function shiftsOfToday(shifts: readonly Shift[], now: number): Shift[] {
  const today = brusselsDayKey(now);
  return shifts.filter((shift) =>
    shift.open ? !isForgottenShift(shift, now) : brusselsDayKey(shift.start) === today,
  );
}
