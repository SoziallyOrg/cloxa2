/**
 * Pure step state and payload building for the 3-step guided correction
 * form. No I/O: `buildCorrectionPayload` returns the same shape
 * `requestCorrection` (`@cloxa/db`) expects, ready to `.parse()`.
 */
import { brusselsDayKey } from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsLongDay,
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
} from "@cloxa/i18n";
import type { RequestCorrectionInput } from "@cloxa/db";

import { LONG_OPEN_SHIFT_MS } from "@cloxa/domain";

import { removalsOf, type Removal } from "./removal";

type Key = Parameters<typeof t>[0];

export type CorrectionKind = "add" | "adjust" | "remove";
export type CorrectionEventType =
  "clock_in" | "clock_out" | "break_start" | "break_end";
/**
 * What an `add` is about: one forgotten moment, or a forgotten pair that goes
 * in as one request (a break inside a shift, a whole shift), because one half
 * alone would not be a valid sequence.
 */
export type CorrectionAddChoice = CorrectionEventType | "break_pair" | "shift_pair";

/** The two events a pair choice adds, in order. */
export const PAIR_EVENT_TYPES = {
  break_pair: ["break_start", "break_end"],
  shift_pair: ["clock_in", "clock_out"],
} as const;

export const isPairChoice = (
  choice: CorrectionAddChoice | null,
): choice is keyof typeof PAIR_EVENT_TYPES =>
  choice === "break_pair" || choice === "shift_pair";

export interface CorrectionTargetOption {
  readonly id: string;
  readonly type: CorrectionEventType;
  /** ISO instant, for display and as the base date/time when adjusting. */
  readonly occurredAtIso: string;
  /** "za 3 okt": set when the moment falls on another day than the shift's day (night shift). */
  readonly dayLabel?: string;
  /** The newest registration of all: nothing after it depends on it. */
  readonly last?: true;
}

/** Days from the shift's day to a moment: 0 is the day itself, 1 is past midnight. */
export type DayOffset = -1 | 0 | 1;

export interface CorrectionFormState {
  readonly step: 1 | 2 | 3;
  readonly kind: CorrectionKind | null;
  /** `add` only: which kind of moment was missed. */
  readonly eventType: CorrectionAddChoice | null;
  /** `add`/`adjust`: local Brussels date, `YYYY-MM-DD`. */
  readonly date: string;
  /** `add`/`adjust`: local Brussels time, `HH:mm` (the start of a pair). */
  readonly time: string;
  /**
   * Days from `date` (the chosen day; the day the shift started) to the moment.
   * `null` until chosen: see `dayOffsetOf`. `-1` is only for adjusting a start.
   */
  readonly dayOffset: DayOffset | null;
  /** Pairs: local Brussels end time, `HH:mm`. */
  readonly endTime: string;
  /** Pairs: the end falls on the day after the start (a night shift). */
  readonly endNextDay: boolean;
  /** Changing a stop to before the end of the last break: when that break ended, `HH:mm`. */
  readonly breakEndTime: string;
  /** The effective event being changed; `remove`: the first one of what goes. */
  readonly targetEventId: string | null;
  readonly reason: string;
}

export const INITIAL_CORRECTION_FORM_STATE: CorrectionFormState = {
  step: 1,
  kind: null,
  eventType: null,
  date: "",
  time: "",
  dayOffset: null,
  endTime: "",
  endNextDay: false,
  breakEndTime: "",
  targetEventId: null,
  reason: "",
};

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Calendar arithmetic on a `YYYY-MM-DD` key (no time zone, so no DST surprises). */
function shiftDate(key: string, days: number): string {
  const [y = 0, m = 1, d = 1] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The instants of an `add`: one, or two for a pair. `null` while incomplete or not in order. */
export function addInstants(state: CorrectionFormState): Date[] | null {
  if (
    state.eventType === null ||
    !DATE_PATTERN.test(state.date) ||
    !TIME_PATTERN.test(state.time)
  ) {
    return null;
  }
  const startDate = shiftDate(state.date, Math.max(0, state.dayOffset ?? 0));
  const start = brusselsLocalToInstant(startDate, state.time);
  if (!isPairChoice(state.eventType)) return [start];
  if (!TIME_PATTERN.test(state.endTime)) return null;
  const end = brusselsLocalToInstant(
    shiftDate(startDate, state.endNextDay ? 1 : 0),
    state.endTime,
  );
  // The RPC wants strictly increasing times; "23:00 to 06:00" needs "volgende dag".
  return end.getTime() > start.getTime() ? [start, end] : null;
}

const targetOf = (
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
) => targets.find((candidate) => candidate.id === state.targetEventId);

/** The days a moment of a shift can be on; only a start can move to the day before. */
export function dayOffsetsFor(type: CorrectionEventType): readonly DayOffset[] {
  return type === "clock_in" ? [-1, 0, 1] : [0, 1];
}

/**
 * The day the moment is on, counted from the day the shift started. Until somebody
 * chooses it is that day itself, also for a stop that was only given days later. The
 * end of a night shift keeps its own day, the one after.
 */
export function dayOffsetOf(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): DayOffset {
  if (state.dayOffset !== null) return state.dayOffset;
  const target = state.kind === "adjust" ? targetOf(state, targets) : undefined;
  if (!target) return 0;
  const at = Date.parse(target.occurredAtIso);
  if (brusselsDayKey(at) !== shiftDate(state.date, 1)) return 0;
  const start = targets
    .slice(0, targets.indexOf(target))
    .findLast((event) => event.type === "clock_in");
  const givenLate =
    start !== undefined && at - Date.parse(start.occurredAtIso) > LONG_OPEN_SHIFT_MS;
  return givenLate ? 0 : 1;
}

/** "vrijdag 25 december", or "zaterdag 26 december (na middernacht)" for the day after. */
export function dayChoiceLabel(date: string, offset: number): string {
  const noon = brusselsLocalToInstant(shiftDate(date, offset), "12:00");
  const day = formatBrusselsLongDay(noon).toLowerCase();
  return offset > 0 ? t("correctionForm.dayAfterMidnight", { day }) : day;
}

/** The new time of an `adjust`, on the chosen day. `null` while incomplete. */
export function adjustedInstant(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): Date | null {
  if (!DATE_PATTERN.test(state.date) || !TIME_PATTERN.test(state.time)) return null;
  const date = shiftDate(state.date, dayOffsetOf(state, targets));
  return brusselsLocalToInstant(date, state.time);
}

/**
 * The break a new stop falls in. Somebody who forgot both the end of a break and the
 * stop gives them days later, one after the other: the real stop is then before that
 * late "break ended", so both have to move, in one question.
 */
export function lateBreakOf(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): { start: Date; end: CorrectionTargetOption } | null {
  const target = state.kind === "adjust" ? targetOf(state, targets) : undefined;
  if (target?.type !== "clock_out") return null;
  const index = targets.indexOf(target);
  const end = targets[index - 1];
  const start = targets[index - 2];
  if (end?.type !== "break_end" || start?.type !== "break_start") return null;
  const stop = adjustedInstant(state, targets)?.getTime();
  if (stop === undefined || stop > Date.parse(end.occurredAtIso)) return null;
  const startAt = new Date(start.occurredAtIso);
  return stop > startAt.getTime() ? { start: startAt, end } : null;
}

/** The real end of that break: after its start and before the stop, else `null`. */
export function lateBreakEnd(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): Date | null {
  const late = lateBreakOf(state, targets);
  const stop = adjustedInstant(state, targets);
  if (!late || !stop || !TIME_PATTERN.test(state.breakEndTime)) return null;
  const day = brusselsDayKey(late.start.getTime());
  const end = [0, 1]
    .map((offset) => brusselsLocalToInstant(shiftDate(day, offset), state.breakEndTime))
    .find((at) => at.getTime() > late.start.getTime());
  return end && end.getTime() < stop.getTime() ? end : null;
}

export interface EndLimit {
  /** "vrijdag" and "08:00": the registration the end must come after. */
  readonly day: string;
  readonly time: string;
  /** The end filled in now is not after it. */
  readonly tooEarly: boolean;
}

/** What the new time of a clock-out must come after; `null` when nothing is known. */
export function endLimit(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): EndLimit | null {
  const target = state.kind === "adjust" ? targetOf(state, targets) : undefined;
  if (target?.type !== "clock_out") return null;
  const index = targets.indexOf(target);
  let previous = targets[index - 1];
  if (!previous || previous.type === "clock_out") return null;
  // A stop before the end of the last break moves that end too (lateBreakOf).
  const breakStart = targets[index - 2];
  if (previous.type === "break_end" && breakStart?.type === "break_start") {
    previous = breakStart;
  }
  const at = new Date(previous.occurredAtIso);
  const end = adjustedInstant(state, targets);
  return {
    day: formatBrusselsLongDay(at).toLowerCase().split(" ")[0]!,
    time: formatBrusselsTime(at),
    tooEarly: end !== null && end.getTime() <= at.getTime(),
  };
}

/** What a `remove` takes away: the choice that starts with the chosen registration. */
export function chosenRemoval(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): Removal<CorrectionTargetOption> | undefined {
  if (state.kind !== "remove" || state.targetEventId === null) return undefined;
  return removalsOf(targets).choices.find(
    ({ events }) => events[0]!.id === state.targetEventId,
  );
}

/** Whether the current step is filled in well enough to move on. */
export function canAdvance(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
  options: CorrectionFormOptions = {},
): boolean {
  if (state.step === 1) return state.kind !== null;

  if (state.step === 2) {
    if (state.kind === "add") {
      return addInstants(state) !== null;
    }
    if (state.kind === "adjust") {
      return (
        state.targetEventId !== null &&
        DATE_PATTERN.test(state.date) &&
        TIME_PATTERN.test(state.time) &&
        (lateBreakOf(state, targets) === null || lateBreakEnd(state, targets) !== null)
      );
    }
    if (state.kind === "remove") {
      return chosenRemoval(state, targets) !== undefined;
    }
    return false;
  }

  // Step 3: the reason is optional for an employee, required for a manager.
  return !options.reasonRequired || state.reason.trim() !== "";
}

export interface CorrectionFormOptions {
  /** A manager's correction always carries a reason (the employee reads it). */
  readonly reasonRequired?: boolean;
}

/** "16:00", or "02:00 (di 1 dec)" when the instant is not on the selected Brussels day. */
export function describeInstant(instant: Date, dayKey: string): string {
  const time = formatBrusselsTime(instant);
  return brusselsDayKey(instant.getTime()) === dayKey
    ? time
    : `${time} (${formatBrusselsShortDate(instant)})`;
}

/** "12:00–12:30", with the day of a time that is not on the given one. */
export function describeRange(start: Date, end: Date | null, dayKey: string): string {
  if (end === null) return `${describeInstant(start, dayKey)}–${t("shifts.openEnd")}`;
  const sameDay = brusselsDayKey(start.getTime()) === brusselsDayKey(end.getTime());
  const from = sameDay ? formatBrusselsTime(start) : describeInstant(start, dayKey);
  return `${from}–${describeInstant(end, dayKey)}`;
}

/** A pause or shift as its first and last time; one that still runs has no end yet. */
export function describeSpan(
  events: readonly { readonly type: string; readonly occurredAtIso: string }[],
  dayKey: string,
): string {
  const last = events.at(-1)!;
  const ended =
    last.type === "clock_out" || (last.type === "break_end" && events.length === 2);
  return describeRange(
    new Date(events[0]!.occurredAtIso),
    ended ? new Date(last.occurredAtIso) : null,
    dayKey,
  );
}

/** The summary's "what was forgotten": first person for an employee, neutral for a manager. */
export function addSummaryKey(choice: CorrectionAddChoice, manager: boolean): Key {
  const prefix = manager ? "manageCorrection" : "correctionForm";
  const names: Record<CorrectionAddChoice, string> = {
    clock_in: "summaryAddClockIn",
    clock_out: "summaryAddClockOut",
    break_start: "summaryAddBreakStart",
    break_end: "summaryAddBreakEnd",
    break_pair: "summaryAddBreakPair",
    shift_pair: "summaryAddShiftPair",
  };
  return `${prefix}.${names[choice]}` as Key;
}

/** "Gestopt met werken om 05:12 (za 3 okt)": the day only when it is another one. */
export function describeMoment(
  typeLabel: string,
  time: string,
  dayLabel?: string,
): string {
  return dayLabel
    ? t("correctionForm.targetOptionOtherDay", { type: typeLabel, time, day: dayLabel })
    : t("correctionForm.targetOption", { type: typeLabel, time });
}

/** A day with one thing to change or remove: that one is chosen already. */
export function withOnlyTarget(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): CorrectionFormState {
  if (state.targetEventId !== null) return state;
  if (state.kind !== "adjust" && state.kind !== "remove") return state;
  const options =
    state.kind === "adjust"
      ? targets
      : removalsOf(targets).choices.map(({ events }) => events[0]!);
  return options.length === 1 ? { ...state, targetEventId: options[0]!.id } : state;
}

/**
 * The site an added registration goes to: the one chosen, else where that day was
 * clocked, else the only one there is. `null`: it is not known, so it is asked.
 */
export function siteOf(
  chosen: string | null,
  daySiteId: string | null,
  sites: readonly { readonly id: string }[],
): string | null {
  const assigned = (id: string | null) => sites.find((site) => site.id === id)?.id;
  return (
    assigned(chosen) ??
    assigned(daySiteId) ??
    (sites.length === 1 ? sites[0]!.id : null)
  );
}

/**
 * The zod input `requestCorrection` (`@cloxa/db`) expects, or `null` when
 * the form isn't complete enough yet (callers should already have gated
 * this with `canAdvance` on every step, so this is a defensive fallback).
 */
export function buildCorrectionPayload(
  state: CorrectionFormState,
  siteId: string | null,
  options: CorrectionFormOptions = {},
  targets: readonly CorrectionTargetOption[] = [],
): RequestCorrectionInput | null {
  // The RPC requires a non-empty reason; an employee may leave it empty (a
  // default is sent), a manager may not.
  const typed = state.reason.trim();
  if (options.reasonRequired && typed === "") return null;
  const reason = typed || t("correctionForm.defaultReason");

  if (state.kind === "add") {
    const instants = addInstants(state);
    if (instants === null || state.eventType === null || siteId === null) return null;
    const types: readonly CorrectionEventType[] = isPairChoice(state.eventType)
      ? PAIR_EVENT_TYPES[state.eventType]
      : [state.eventType];
    return {
      kind: "add",
      events: types.map((type, index) => ({
        type,
        occurredAt: instants[index]!.toISOString(),
        siteId,
      })),
      reason,
    };
  }

  if (state.kind === "adjust") {
    const instant = adjustedInstant(state, targets);
    if (state.targetEventId === null || instant === null) return null;
    const lateBreak = lateBreakOf(state, targets);
    const breakEnd = lateBreakEnd(state, targets);
    if (lateBreak && !breakEnd) return null;
    return {
      kind: "adjust",
      events: [
        ...(lateBreak && breakEnd
          ? [
              {
                targetEventId: lateBreak.end.id,
                occurredAt: breakEnd.toISOString(),
              },
            ]
          : []),
        { targetEventId: state.targetEventId, occurredAt: instant.toISOString() },
      ],
      reason,
    };
  }

  if (state.kind === "remove") {
    const removal = chosenRemoval(state, targets);
    if (!removal) return null;
    return {
      kind: "remove",
      targetEventIds: removal.events.map(({ id }) => id),
      reason,
    };
  }

  return null;
}
