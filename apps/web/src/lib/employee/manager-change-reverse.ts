/**
 * "Klopt niet" as one tap: the question that undoes a manager's change, built
 * from data the notice already has, as the starting state of the correction
 * form at its last step (the summary). Pure. `null` when the change cannot be
 * undone by one simple request; the form then starts empty, as for any question.
 *
 *   manager adjusted one event  -> adjust that event back to the old time
 *   manager added one event     -> remove that event
 *   manager removed 1 or 2      -> add the old time(s) (a pair: shift or break)
 */
import { brusselsDayKey } from "@cloxa/domain";
import { formatBrusselsTime } from "@cloxa/i18n";

import type { CorrectionFormState } from "@/lib/corrections/form";

/** A registration the manager replaced or removed (the "was"). */
export interface ReverseOldEvent {
  readonly type: string;
  /** ISO instant. */
  readonly occurredAt: string;
}

/** A registration the manager's change wrote (carries the change's id). */
export interface ReverseNewEvent {
  readonly id: string;
  readonly type: string;
  /** ISO instant. */
  readonly occurredAt: string;
  /** The registration it replaces (an adjustment), if any. */
  readonly supersedesEventId: string | null;
}

export interface ReverseInput {
  readonly kind: string;
  /** The change's targets in request order, with their ids. Every one must be known. */
  readonly oldEvents: readonly (ReverseOldEvent & { readonly id: string })[];
  /** Effective events written by the change (not voids). */
  readonly newEvents: readonly ReverseNewEvent[];
  /** The days the form lists, with their selectable events (`correctionDays`). */
  readonly days: readonly {
    readonly key: string;
    readonly targets: readonly { readonly id: string }[];
  }[];
}

export type ReverseStart = Pick<
  CorrectionFormState,
  | "step"
  | "kind"
  | "eventType"
  | "date"
  | "time"
  | "dayOffset"
  | "endTime"
  | "endNextDay"
  | "targetEventId"
>;

const dayNumber = (key: string): number => {
  const [y = 0, m = 1, d = 1] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};
const time = (iso: string) => formatBrusselsTime(new Date(iso));
const dayOf = (iso: string) => brusselsDayKey(Date.parse(iso));

const BLANK = {
  eventType: null,
  date: "",
  time: "",
  dayOffset: 0,
  endTime: "",
  endNextDay: false,
  targetEventId: null,
} as const;

export function reverseOfManagerChange(input: ReverseInput): ReverseStart | null {
  const dayWith = (eventId: string) =>
    input.days.find((day) => day.targets.some((target) => target.id === eventId));

  if (input.kind === "adjust") {
    const [old, ...rest] = input.oldEvents;
    if (!old || rest.length > 0) return null;
    const written = input.newEvents.find((event) => event.supersedesEventId === old.id);
    if (!written || input.newEvents.length !== 1) return null;
    const day = dayWith(written.id);
    if (!day) return null;
    // The form moves the time from the registration's own day: -1, 0 or +1.
    const offset =
      dayNumber(dayOf(old.occurredAt)) - dayNumber(dayOf(written.occurredAt));
    if (offset !== -1 && offset !== 0 && offset !== 1) return null;
    return {
      ...BLANK,
      step: 3,
      kind: "adjust",
      date: day.key,
      time: time(old.occurredAt),
      dayOffset: offset,
      targetEventId: written.id,
    };
  }

  if (input.kind === "add") {
    const [written, ...rest] = input.newEvents;
    // The form removes one registration at a time: a pair is a normal question.
    if (!written || rest.length > 0) return null;
    const day = dayWith(written.id);
    if (!day) return null;
    return {
      ...BLANK,
      step: 3,
      kind: "remove",
      date: day.key,
      targetEventId: written.id,
    };
  }

  if (input.kind === "remove") {
    const [first, second, ...rest] = input.oldEvents;
    if (!first || rest.length > 0) return null;
    const date = dayOf(first.occurredAt);
    if (!input.days.some((day) => day.key === date)) return null;
    const single = ["clock_in", "clock_out", "break_start", "break_end"] as const;
    if (!second) {
      const type = single.find((candidate) => candidate === first.type);
      if (!type) return null;
      return {
        ...BLANK,
        step: 3,
        kind: "add",
        eventType: type,
        date,
        time: time(first.occurredAt),
      };
    }
    const pair =
      first.type === "clock_in" && second.type === "clock_out"
        ? "shift_pair"
        : first.type === "break_start" && second.type === "break_end"
          ? "break_pair"
          : null;
    const gap = dayNumber(dayOf(second.occurredAt)) - dayNumber(date);
    if (
      pair === null ||
      Date.parse(second.occurredAt) <= Date.parse(first.occurredAt) ||
      (gap !== 0 && gap !== 1)
    ) {
      return null;
    }
    return {
      ...BLANK,
      step: 3,
      kind: "add",
      eventType: pair,
      date,
      time: time(first.occurredAt),
      endTime: time(second.occurredAt),
      endNextDay: gap === 1,
    };
  }

  return null;
}
