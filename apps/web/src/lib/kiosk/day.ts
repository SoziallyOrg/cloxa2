/**
 * What a kiosk says about time, as plain numbers: the start screen (only when the
 * tablet shows times) and the person's own day after the PIN. Same shift rules as the
 * rest of the app. Pure; the texts are made on the screen.
 */
import type { KioskEventRow, KioskShiftState } from "@cloxa/db";
import {
  brusselsDayKey,
  deriveShifts,
  type ClockEvent,
  type Shift,
} from "@cloxa/domain";

import { LONG_OPEN_SHIFT_MS } from "@/components/clock/klok-hero";

/** The database already left out what was replaced: ids only keep the order here. */
function shiftsOf(events: readonly KioskEventRow[]): Shift[] {
  return deriveShifts(
    events.map((event, index): ClockEvent => ({
      id: String(index),
      type: event.type,
      occurredAt: Date.parse(event.at),
      employeeId: "",
      siteId: "",
      source: event.corrected === true ? "correction" : "kiosk",
    })),
  );
}

/** Worked so far, without breaks; an open break stops the count where it began. */
export function workedSoFarMs(shift: Shift, now: number): number {
  if (!shift.open) return shift.netMs;
  const pausedAt = shift.breaks.find((pause) => pause.end === null)?.start;
  return Math.max(0, (pausedAt ?? now) - shift.start - shift.breakMs);
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** Longer than a shift can be: a stop was forgotten. */
const isForgotten = (shift: Shift, now: number) =>
  shift.open && now - shift.start > LONG_OPEN_SHIFT_MS;

/** The shifts that count as today: started today, or a night shift still going on. */
function todayShifts(shifts: readonly Shift[], now: number): Shift[] {
  const today = brusselsDayKey(now);
  return shifts.filter(
    (shift) =>
      !isForgotten(shift, now) && (shift.open || brusselsDayKey(shift.start) === today),
  );
}

export interface KioskTileTime {
  readonly workedMs: number;
  /** When the last shift of today ended; null while working. */
  readonly stoppedAt: number | null;
}

/**
 * The time on a name tile. Null when there is nothing to show today, and also for a
 * forgotten stop: "51u" on a shared screen helps nobody, the person sees it after the PIN (the
 * database leaves those out too).
 */
export function tileTime(
  events: readonly KioskEventRow[] | null,
  now: number,
): KioskTileTime | null {
  if (events === null) return null;
  const shifts = todayShifts(shiftsOf(events), now);
  const last = shifts.at(-1);
  if (!last) return null;
  return {
    workedMs: sum(shifts.map((shift) => workedSoFarMs(shift, now))),
    stoppedAt: last.end,
  };
}

export type KioskNotice =
  /** Still clocked in (or on a break) since long ago: stop first. */
  | { readonly kind: "forgotten"; readonly since: number }
  /** A stop that came far too late and that nobody corrected yet. */
  | { readonly kind: "long"; readonly start: number; readonly end: number };

export interface KioskDay {
  /** Start of the shift (or of the break) that is going on. */
  readonly since: number | null;
  readonly startedAt: number | null;
  readonly stoppedAt: number | null;
  readonly breakMs: number;
  readonly onBreak: boolean;
  readonly workedMs: number;
  readonly weekMs: number;
  readonly weekDays: number;
  /** What needs a look; null when nothing does. */
  readonly notice: KioskNotice | null;
}

const NOTICE_WINDOW_MS = 7 * 24 * 3600 * 1000;

/** The person's own day and week, after the PIN. */
export function ownDay(
  record: { weekStart: string; events: readonly KioskEventRow[] },
  state: KioskShiftState,
  now: number,
): KioskDay {
  const shifts = shiftsOf(record.events);
  const today = todayShifts(shifts, now);
  const open = shifts.find((shift) => shift.open) ?? null;
  const pause = open?.breaks.find((entry) => entry.end === null) ?? null;
  const weekStart = Date.parse(record.weekStart);
  const week = shifts.filter(
    (shift) => shift.start >= weekStart && !isForgotten(shift, now),
  );
  const tooLong = shifts.findLast(
    (shift) =>
      shift.end !== null &&
      !shift.edited &&
      shift.end - shift.start > LONG_OPEN_SHIFT_MS &&
      now - shift.end < NOTICE_WINDOW_MS,
  );

  return {
    since: state === "off" || open === null ? null : (pause?.start ?? open.start),
    startedAt: today[0]?.start ?? null,
    stoppedAt: state === "off" ? (today.at(-1)?.end ?? null) : null,
    breakMs: sum(today.map((shift) => shift.breakMs)),
    onBreak: state === "on_break",
    workedMs: sum(today.map((shift) => workedSoFarMs(shift, now))),
    weekMs: sum(week.map((shift) => workedSoFarMs(shift, now))),
    weekDays: new Set(week.map((shift) => brusselsDayKey(shift.start))).size,
    notice:
      open !== null && isForgotten(open, now)
        ? { kind: "forgotten", since: pause?.start ?? open.start }
        : tooLong && tooLong.end !== null
          ? { kind: "long", start: tooLong.start, end: tooLong.end }
          : null,
  };
}
