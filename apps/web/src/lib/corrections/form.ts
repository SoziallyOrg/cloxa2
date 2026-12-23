/**
 * Pure step state and payload building for the 3-step guided correction
 * form. No I/O: `buildCorrectionPayload` returns the same shape
 * `requestCorrection` (`@cloxa/db`) expects, ready to `.parse()`.
 */
import { brusselsDayKey } from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
} from "@cloxa/i18n";
import type { RequestCorrectionInput } from "@cloxa/db";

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
}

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
   * Days from the base date (`add`: the chosen day; `adjust`: the registration's
   * own day) to the moment: 23:55 to 00:05 is "volgende dag". `-1` is `adjust` only.
   */
  readonly dayOffset: -1 | 0 | 1;
  /** Pairs: local Brussels end time, `HH:mm`. */
  readonly endTime: string;
  /** Pairs: the end falls on the day after the start (a night shift). */
  readonly endNextDay: boolean;
  /** `adjust`/`remove`: the effective event being changed. */
  readonly targetEventId: string | null;
  readonly reason: string;
}

export const INITIAL_CORRECTION_FORM_STATE: CorrectionFormState = {
  step: 1,
  kind: null,
  eventType: null,
  date: "",
  time: "",
  dayOffset: 0,
  endTime: "",
  endNextDay: false,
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
  const startDate = shiftDate(state.date, Math.max(0, state.dayOffset));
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

/**
 * The new time of an `adjust`. It starts from the moment's own day (the clock-out of a
 * night shift sits on the day after `state.date`, the shift's day), moved by the chosen
 * day offset: 23:55 to 00:05 is "volgende dag". `null` while incomplete.
 */
export function adjustedInstant(
  state: CorrectionFormState,
  target: CorrectionTargetOption | undefined,
): Date | null {
  if (!DATE_PATTERN.test(state.date) || !TIME_PATTERN.test(state.time)) return null;
  const ownDay = target ? brusselsDayKey(Date.parse(target.occurredAtIso)) : state.date;
  return brusselsLocalToInstant(shiftDate(ownDay, state.dayOffset), state.time);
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
        TIME_PATTERN.test(state.time)
      );
    }
    if (state.kind === "remove") {
      return state.targetEventId !== null && targets.length > 0;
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

/** A day with one registration to change or remove: that one is chosen already. */
export function withOnlyTarget(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
): CorrectionFormState {
  const only = targets.length === 1 ? targets[0] : undefined;
  if (!only || state.targetEventId !== null) return state;
  if (state.kind !== "adjust" && state.kind !== "remove") return state;
  return { ...state, targetEventId: only.id };
}

/**
 * The zod input `requestCorrection` (`@cloxa/db`) expects, or `null` when
 * the form isn't complete enough yet (callers should already have gated
 * this with `canAdvance` on every step, so this is a defensive fallback).
 */
export function buildCorrectionPayload(
  state: CorrectionFormState,
  siteId: string,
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
    if (instants === null || state.eventType === null) return null;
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
    const instant = adjustedInstant(
      state,
      targets.find((candidate) => candidate.id === state.targetEventId),
    );
    if (state.targetEventId === null || instant === null) return null;
    return {
      kind: "adjust",
      events: [
        { targetEventId: state.targetEventId, occurredAt: instant.toISOString() },
      ],
      reason,
    };
  }

  if (state.kind === "remove") {
    if (state.targetEventId === null) return null;
    return { kind: "remove", targetEventIds: [state.targetEventId], reason };
  }

  return null;
}
