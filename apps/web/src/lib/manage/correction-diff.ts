/**
 * Pure "voor -> na" diff building for a correction request, for the
 * manager's Aanvragen page. Replays the proposal against the employee's
 * current effective events with `@cloxa/domain`, so the resulting shift
 * shown to the manager is the same shape the employee sees.
 */
import {
  deriveShifts,
  effectiveEvents,
  type ClockEvent,
  type ClockEventType,
  type Shift,
} from "@cloxa/domain";

export interface ProposedAddEvent {
  readonly type: ClockEventType;
  readonly occurred_at: string;
  readonly site_id: string;
}

export interface ProposedAdjustEvent {
  readonly target_event_id: string;
  readonly occurred_at: string;
}

export type CorrectionKind = "add" | "adjust" | "remove";

export interface CorrectionRequestLike {
  readonly kind: CorrectionKind;
  readonly targetEventIds: readonly string[];
  readonly proposed: {
    readonly events?: readonly (ProposedAddEvent | ProposedAdjustEvent)[];
  };
}

export interface EventChange {
  readonly type: ClockEventType;
  /** ISO instant, `null` when the event is newly added. */
  readonly beforeIso: string | null;
  /** ISO instant, `null` when the event is removed. */
  readonly afterIso: string | null;
}

export interface CorrectionDiff {
  readonly changes: readonly EventChange[];
  readonly beforeShifts: readonly Shift[];
  readonly afterShifts: readonly Shift[];
  /**
   * The resulting shifts that contain the changed events (by membership, not
   * by distance in time). Empty when that is unclear: a changed event that is
   * in no shift or on the border of two. Better no range than a wrong one.
   */
  readonly affectedShifts: readonly Shift[];
}

/** Whether `at` lies in the shift, borders included; an open shift has no end yet. */
function shiftHolds(shift: Shift, at: number): boolean {
  return at >= shift.start && (shift.end === null || at <= shift.end);
}

/**
 * The shifts that hold the given instants. `strict` (add, adjust): every
 * instant must sit in exactly one shift, or the answer is "unclear". Not
 * strict (remove): an instant in no shift is fine (the event is gone); only
 * a border shared by two shifts is unclear.
 */
function shiftsHolding(
  shifts: readonly Shift[],
  instants: readonly number[],
  strict: boolean,
): Shift[] {
  const found = new Set<Shift>();
  for (const at of instants) {
    const holders = shifts.filter((shift) => shiftHolds(shift, at));
    if (holders.length > 1 || (strict && holders.length === 0)) return [];
    for (const holder of holders) found.add(holder);
  }
  return shifts.filter((shift) => found.has(shift));
}

let addCounter = 0;

/**
 * `employeeEvents` is the employee's raw event log (any order); this
 * function derives effective events itself, both before and after applying
 * the proposal.
 */
export function buildCorrectionDiff(
  request: CorrectionRequestLike,
  employeeEvents: readonly ClockEvent[],
): CorrectionDiff {
  const before = effectiveEvents(employeeEvents);
  const beforeShifts = deriveShifts(before);
  const beforeById = new Map(before.map((event) => [event.id, event]));

  const changes: EventChange[] = [];
  let after: ClockEvent[];
  /** Where the changed events sit once the proposal is applied (or were, if removed). */
  const touchedInstants: number[] = [];

  if (request.kind === "add") {
    const additions = (request.proposed.events ?? []) as ProposedAddEvent[];
    const referenceEmployeeId = before[0]?.employeeId ?? "";
    const added: ClockEvent[] = additions.map((event) => ({
      id: `proposed-${(addCounter += 1)}`,
      type: event.type,
      occurredAt: Date.parse(event.occurred_at),
      employeeId: referenceEmployeeId,
      siteId: event.site_id,
      source: "correction",
    }));
    after = [...before, ...added];
    for (const event of additions) {
      touchedInstants.push(Date.parse(event.occurred_at));
      changes.push({ type: event.type, beforeIso: null, afterIso: event.occurred_at });
    }
  } else if (request.kind === "adjust") {
    const adjustments = (request.proposed.events ?? []) as ProposedAdjustEvent[];
    const byTarget = new Map(
      adjustments.map((event) => [event.target_event_id, event.occurred_at]),
    );
    after = before.map((event) => {
      const newIso = byTarget.get(event.id);
      if (newIso === undefined) return event;
      return { ...event, occurredAt: Date.parse(newIso), source: "correction" };
    });
    for (const [targetId, newIso] of byTarget) {
      const original = beforeById.get(targetId);
      if (original === undefined) continue;
      touchedInstants.push(Date.parse(newIso));
      changes.push({
        type: original.type,
        beforeIso: new Date(original.occurredAt).toISOString(),
        afterIso: newIso,
      });
    }
  } else {
    const targets = new Set(request.targetEventIds);
    after = before.filter((event) => !targets.has(event.id));
    for (const targetId of targets) {
      const original = beforeById.get(targetId);
      if (original === undefined) continue;
      touchedInstants.push(original.occurredAt);
      changes.push({
        type: original.type,
        beforeIso: new Date(original.occurredAt).toISOString(),
        afterIso: null,
      });
    }
  }

  const sortedAfter = after
    .slice()
    .sort((a, b) => a.occurredAt - b.occurredAt || a.id.localeCompare(b.id));
  const afterShifts = deriveShifts(effectiveEvents(sortedAfter));

  const affectedShifts =
    touchedInstants.length === 0
      ? []
      : shiftsHolding(afterShifts, touchedInstants, request.kind !== "remove");

  return { changes, beforeShifts, afterShifts, affectedShifts };
}
