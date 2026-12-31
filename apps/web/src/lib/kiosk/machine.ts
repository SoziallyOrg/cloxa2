/**
 * The kiosk screen as a pure state machine: idle (name tiles) → pin → action
 * → done → back to idle. Timers live in the component; this only says how
 * long each phase may stay on screen. The person's own hours (`day`) live only in the
 * action phase: they are gone with it.
 */
import type { KioskShiftState } from "@cloxa/db";

import { ACTION_TIMEOUT_MS } from "./action-error";
import type { KioskDay } from "./day";
import type { KioskErrorView } from "./error-view";

export type KioskClockType = "clock_in" | "clock_out" | "break_start" | "break_end";

export interface KioskPerson {
  readonly id: string;
  readonly name: string;
  readonly hasPin: boolean;
}

export type KioskPhase =
  | { readonly kind: "idle" }
  | {
      readonly kind: "pin";
      readonly person: KioskPerson;
      readonly busy: boolean;
      readonly error: KioskErrorView | null;
    }
  | {
      readonly kind: "action";
      readonly person: KioskPerson;
      /** Kept only until done or timeout: the clock call needs it again. */
      readonly pin: string;
      readonly state: KioskShiftState;
      /** Null when this tablet does not show own hours. */
      readonly day: KioskDay | null;
      readonly busy: boolean;
      readonly error: KioskErrorView | null;
    }
  | {
      readonly kind: "done";
      readonly person: KioskPerson;
      readonly clockType: KioskClockType;
      /** Brussels wall time of the recorded event, e.g. `08:02`. */
      readonly time: string;
      /** The shift was forgotten: there is still something to do or to say after this. */
      readonly forgotten: boolean;
    };

export type KioskEvent =
  | { readonly type: "select"; readonly person: KioskPerson }
  | { readonly type: "back" }
  | { readonly type: "submitPin" }
  | {
      readonly type: "statusOk";
      readonly employeeId: string;
      readonly pin: string;
      readonly state: KioskShiftState;
      readonly day: KioskDay | null;
    }
  | { readonly type: "submitAction" }
  | {
      readonly type: "clockOk";
      readonly employeeId: string;
      readonly clockType: KioskClockType;
      readonly time: string;
    }
  | {
      readonly type: "failed";
      readonly employeeId: string;
      readonly error: KioskErrorView;
    }
  | { readonly type: "timeout" };

export const IDLE_PHASE: KioskPhase = { kind: "idle" };

/** The confirmation stays 5 seconds; any other screen 30 seconds without a touch. */
export const DONE_RETURN_MS = 5_000;
/** After a forgotten stop there is something to read. */
export const DONE_FORGOTTEN_RETURN_MS = 15_000;
export const INACTIVITY_RETURN_MS = 30_000;
/**
 * While a call is in flight the screen waits for its answer (the call itself
 * gives up after {@link ACTION_TIMEOUT_MS}), not for a touch. This cap is only
 * a safety net, so the PIN never stays on screen if no answer ever arrives.
 */
export const BUSY_RETURN_MS = ACTION_TIMEOUT_MS + 5_000;

export function returnDelayMs(phase: KioskPhase): number | null {
  switch (phase.kind) {
    case "idle":
      return null;
    case "done":
      return phase.forgotten ? DONE_FORGOTTEN_RETURN_MS : DONE_RETURN_MS;
    default:
      return phase.busy ? BUSY_RETURN_MS : INACTIVITY_RETURN_MS;
  }
}

/** An answer only counts for the call this screen is still waiting for. */
function awaits(
  phase: KioskPhase,
  employeeId: string,
): phase is Extract<KioskPhase, { kind: "pin" | "action" }> {
  return (
    (phase.kind === "pin" || phase.kind === "action") &&
    phase.busy &&
    phase.person.id === employeeId
  );
}

/**
 * Late answers are ignored: after a timeout, "Terug" or a new name, an
 * answer that still arrives (e.g. a clockOk) finds no busy screen for that
 * person and changes nothing. The event it may have recorded stays recorded;
 * the next PIN check shows the person's real status.
 */
export function kioskReducer(phase: KioskPhase, event: KioskEvent): KioskPhase {
  switch (event.type) {
    case "timeout":
    case "back":
      return IDLE_PHASE;

    case "select":
      return phase.kind === "idle"
        ? { kind: "pin", person: event.person, busy: false, error: null }
        : phase;

    case "submitPin":
      return phase.kind === "pin" ? { ...phase, busy: true, error: null } : phase;

    case "statusOk":
      return phase.kind === "pin" && awaits(phase, event.employeeId)
        ? {
            kind: "action",
            person: phase.person,
            pin: event.pin,
            state: event.state,
            day: event.day,
            busy: false,
            error: null,
          }
        : phase;

    case "submitAction":
      return phase.kind === "action" ? { ...phase, busy: true, error: null } : phase;

    case "clockOk":
      return phase.kind === "action" && awaits(phase, event.employeeId)
        ? {
            kind: "done",
            person: phase.person,
            clockType: event.clockType,
            time: event.time,
            forgotten:
              (event.clockType === "clock_out" || event.clockType === "break_end") &&
              phase.day?.notice?.kind === "forgotten",
          }
        : phase;

    case "failed":
      if (event.error.unpaired) return IDLE_PHASE;
      if (!awaits(phase, event.employeeId)) return phase;
      if (phase.kind === "pin") return { ...phase, busy: false, error: event.error };
      // A lockout or pause during the action means typing the PIN again.
      return event.error.pinAgain
        ? { kind: "pin", person: phase.person, busy: false, error: event.error }
        : { ...phase, busy: false, error: event.error };
  }
}

/** `Jan Janssens` → `Jan`, for the confirmation. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
