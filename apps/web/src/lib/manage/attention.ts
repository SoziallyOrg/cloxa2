/**
 * Pure "aandacht nodig" rules for the manager's Vandaag board. No I/O: the
 * page reads real data (shifts, schedules, pending corrections) and passes
 * plain values in here.
 */
import { brusselsDayKey, clockSpanMs } from "@cloxa/domain";

import { addDays } from "@/lib/corrections/days";

const FORGOT_CLOCK_OUT_MS = 12 * 3600 * 1000;
const PLANNED_END_GRACE_MS = 2 * 3600 * 1000;
const LONG_BREAK_MS = 60 * 60 * 1000;
const NOT_STARTED_GRACE_MS = 15 * 60 * 1000;
const OFFLINE_DELAY_MS = 5 * 60 * 1000;
const OFFLINE_WEEKLY_MIN = 3;
/** Closed shifts are looked at for today and the 6 Brussels days before. */
export const REVIEW_DAYS = 7;

export type AttentionReason =
  | "forgotClockOut"
  | "reviewShift"
  | "longBreak"
  | "notStarted"
  | "offlineDelayed"
  | "offlineWeekly"
  | "pendingQuestions";

export interface AttentionItem {
  readonly id: string;
  readonly employeeId: string;
  readonly employeeName: string;
  readonly reason: AttentionReason;
  /** `pendingQuestions`: how many are pending; `offlineWeekly`: how many events. */
  readonly count?: number;
  /**
   * `forgotClockOut`, no schedule involved: how long the shift has been open.
   * `reviewShift`: the shift's net worked time.
   */
  readonly durationMs?: number;
  /** `forgotClockOut` / `reviewShift`, past the schedule: the planned end (epoch ms). */
  readonly plannedEnd?: number;
  /**
   * `reviewShift`: start and end of the closed shift (epoch ms).
   * `forgotClockOut`, no schedule involved: only the start.
   */
  readonly shiftStart?: number;
  readonly shiftEnd?: number;
}

export interface OpenShiftStatus {
  readonly employeeId: string;
  readonly employeeName: string;
  /** Epoch ms the open shift started. */
  readonly startedAt: number;
  /** Epoch ms the current open break started, or `null` when not on break. */
  readonly openBreakStartedAt: number | null;
  /** Epoch ms this shift was planned to end (its schedule block), or `null`. */
  readonly plannedEnd: number | null;
}

export interface ScheduledStart {
  readonly employeeId: string;
  readonly employeeName: string;
  /** Epoch ms of today's scheduled start. */
  readonly startAt: number;
}

/**
 * Open shift that is probably forgotten: longer than 12h, or (with a
 * schedule) more than 2h past the planned end. Starting on the previous
 * calendar day proves nothing: night shifts are normal.
 */
export function forgottenClockOuts(
  shifts: readonly OpenShiftStatus[],
  now: number,
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const shift of shifts) {
    const pastPlannedEnd =
      shift.plannedEnd !== null && now > shift.plannedEnd + PLANNED_END_GRACE_MS;
    const tooLong = now - shift.startedAt > FORGOT_CLOCK_OUT_MS;
    if (!pastPlannedEnd && !tooLong) continue;
    items.push({
      id: `forgot-${shift.employeeId}`,
      employeeId: shift.employeeId,
      employeeName: shift.employeeName,
      reason: "forgotClockOut",
      // The note names the more specific reason: the plan, else the length.
      ...(pastPlannedEnd && shift.plannedEnd !== null
        ? { plannedEnd: shift.plannedEnd }
        : {
            durationMs: clockSpanMs(shift.startedAt, now),
            shiftStart: shift.startedAt,
          }),
    });
  }
  return items;
}

export interface ClosedShiftStatus {
  readonly employeeId: string;
  readonly employeeName: string;
  /** Epoch ms. */
  readonly start: number;
  readonly end: number;
  /** Worked time without breaks. */
  readonly netMs: number;
  /** Epoch ms this shift was planned to end (its schedule block), or `null`. */
  readonly plannedEnd: number | null;
  /** A correction already touched this shift: someone looked at it. */
  readonly edited: boolean;
}

/**
 * The "second look" rule for one closed shift: more than 12h net, or ended
 * more than 2h after the planned end (when there is a schedule).
 */
export function isLongShift(
  netMs: number,
  end: number,
  plannedEnd: number | null,
): boolean {
  return (
    netMs > FORGOT_CLOCK_OUT_MS ||
    (plannedEnd !== null && end > plannedEnd + PLANNED_END_GRACE_MS)
  );
}

/**
 * Closed shift worth a second look, started in the last 7 Brussels days:
 * more than 12h net, or (with a schedule) ended more than 2h after the
 * planned end. The same limits as a forgotten clock-out, because that is
 * usually what it was: Stop pressed the next morning. A corrected shift
 * (`edited`) no longer shows. Not a judgement: the hours may be right.
 */
export function reviewShifts(
  shifts: readonly ClosedShiftStatus[],
  now: number,
): AttentionItem[] {
  const oldestDay = addDays(brusselsDayKey(now), -(REVIEW_DAYS - 1));
  const items: AttentionItem[] = [];
  for (const shift of shifts) {
    if (shift.edited || brusselsDayKey(shift.start) < oldestDay) continue;
    const pastPlannedEnd =
      shift.plannedEnd !== null && shift.end > shift.plannedEnd + PLANNED_END_GRACE_MS;
    const tooLong = shift.netMs > FORGOT_CLOCK_OUT_MS;
    if (!pastPlannedEnd && !tooLong) continue;
    items.push({
      id: `review-${shift.employeeId}-${shift.start}`,
      employeeId: shift.employeeId,
      employeeName: shift.employeeName,
      reason: "reviewShift",
      shiftStart: shift.start,
      shiftEnd: shift.end,
      durationMs: shift.netMs,
      ...(pastPlannedEnd && shift.plannedEnd !== null
        ? { plannedEnd: shift.plannedEnd }
        : {}),
    });
  }
  return items;
}

/** Open break over 60 minutes. */
export function longBreaks(
  shifts: readonly OpenShiftStatus[],
  now: number,
): AttentionItem[] {
  return shifts
    .filter(
      (shift) =>
        shift.openBreakStartedAt !== null &&
        now - shift.openBreakStartedAt > LONG_BREAK_MS,
    )
    .map((shift) => ({
      id: `break-${shift.employeeId}`,
      employeeId: shift.employeeId,
      employeeName: shift.employeeName,
      reason: "longBreak" as const,
    }));
}

/** Scheduled start passed by 15 minutes and no clock_in yet. */
export function notStartedAttention(
  scheduled: readonly ScheduledStart[],
  clockedInEmployeeIds: ReadonlySet<string>,
  now: number,
): AttentionItem[] {
  return scheduled
    .filter(
      (entry) =>
        now - entry.startAt > NOT_STARTED_GRACE_MS &&
        !clockedInEmployeeIds.has(entry.employeeId),
    )
    .map((entry) => ({
      id: `notstarted-${entry.employeeId}`,
      employeeId: entry.employeeId,
      employeeName: entry.employeeName,
      reason: "notStarted" as const,
    }));
}

export interface OfflineEvent {
  readonly employeeId: string;
  readonly employeeName: string;
  /** Epoch ms the fact refers to (the captured device time). */
  readonly occurredAt: number;
  /** Epoch ms the server received it. */
  readonly serverAt: number;
}

/**
 * Offline events synced today (Brussels) that reached the server more than 5
 * minutes after their captured time (ADR 006). Keyed on the sync day, so an
 * event backdated to yesterday still shows today. One item per employee.
 */
export function offlineDelayedAttention(
  events: readonly OfflineEvent[],
  now: number,
): AttentionItem[] {
  const today = brusselsDayKey(now);
  const seen = new Set<string>();
  const items: AttentionItem[] = [];
  for (const event of events) {
    if (
      seen.has(event.employeeId) ||
      brusselsDayKey(event.serverAt) !== today ||
      event.serverAt - event.occurredAt <= OFFLINE_DELAY_MS
    ) {
      continue;
    }
    seen.add(event.employeeId);
    items.push({
      id: `offline-${event.employeeId}`,
      employeeId: event.employeeId,
      employeeName: event.employeeName,
      reason: "offlineDelayed",
    });
  }
  return items;
}

/**
 * Employees with 3 or more offline events among `events` (the caller passes
 * this week's, by sync time): a pattern worth a look, not an accusation.
 */
export function offlineWeeklyAttention(
  events: readonly OfflineEvent[],
): AttentionItem[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const event of events) {
    const current = counts.get(event.employeeId);
    counts.set(event.employeeId, {
      name: event.employeeName,
      count: (current?.count ?? 0) + 1,
    });
  }
  return [...counts]
    .filter(([, entry]) => entry.count >= OFFLINE_WEEKLY_MIN)
    .map(([employeeId, entry]) => ({
      id: `offline-week-${employeeId}`,
      employeeId,
      employeeName: entry.name,
      reason: "offlineWeekly" as const,
      count: entry.count,
    }));
}

/** One summary item for the pending correction requests, when there are any. */
export function pendingQuestionsAttention(count: number): AttentionItem[] {
  if (count <= 0) return [];
  return [
    {
      id: "pending-questions",
      employeeId: "",
      employeeName: "",
      reason: "pendingQuestions",
      count,
    },
  ];
}

export interface BuildAttentionInput {
  readonly openShifts: readonly OpenShiftStatus[];
  /** Closed shifts of the last days; see `reviewShifts`. */
  readonly closedShifts?: readonly ClosedShiftStatus[];
  readonly scheduledStarts: readonly ScheduledStart[];
  readonly clockedInEmployeeIds: ReadonlySet<string>;
  /** This Brussels week's offline events, by sync time (`server_at`). */
  readonly offlineEvents: readonly OfflineEvent[];
  readonly pendingCorrectionsCount: number;
  readonly now: number;
}

/** Every "aandacht nodig" rule, combined in a stable order. */
export function buildAttention(input: BuildAttentionInput): AttentionItem[] {
  return [
    ...forgottenClockOuts(input.openShifts, input.now),
    ...reviewShifts(input.closedShifts ?? [], input.now),
    ...longBreaks(input.openShifts, input.now),
    ...notStartedAttention(
      input.scheduledStarts,
      input.clockedInEmployeeIds,
      input.now,
    ),
    ...offlineDelayedAttention(input.offlineEvents, input.now),
    ...offlineWeeklyAttention(input.offlineEvents),
    ...pendingQuestionsAttention(input.pendingCorrectionsCount),
  ];
}

/** Most important first: what the one orange line on Vandaag shows. */
const PRIORITY: readonly AttentionReason[] = [
  "forgotClockOut",
  "reviewShift",
  "longBreak",
  "notStarted",
  "offlineDelayed",
  "offlineWeekly",
];

export interface PersonAttention {
  /** All of this person's issues, most important first, contradictions removed. */
  readonly items: readonly AttentionItem[];
  readonly primary: AttentionItem;
  /** How many issues come on top of `primary` ("+1"). */
  readonly extra: number;
}

/**
 * Per employee: their issues ordered by importance, one summary. A forgotten
 * clock-out swallows "nog niet gestart": the open shift is the actual issue,
 * not today's missing start. Summary items without a person
 * (pending questions) are left out.
 */
export function attentionByEmployee(
  items: readonly AttentionItem[],
): Map<string, PersonAttention> {
  const grouped = new Map<string, AttentionItem[]>();
  for (const item of items) {
    if (item.employeeId === "" || !PRIORITY.includes(item.reason)) continue;
    const list = grouped.get(item.employeeId) ?? [];
    list.push(item);
    grouped.set(item.employeeId, list);
  }

  const result = new Map<string, PersonAttention>();
  for (const [employeeId, list] of grouped) {
    const forgot = list.some((item) => item.reason === "forgotClockOut");
    const sorted = list
      .filter((item) => !(forgot && item.reason === "notStarted"))
      .sort((a, b) => PRIORITY.indexOf(a.reason) - PRIORITY.indexOf(b.reason));
    const [primary] = sorted;
    if (!primary) continue;
    result.set(employeeId, { items: sorted, primary, extra: sorted.length - 1 });
  }
  return result;
}
