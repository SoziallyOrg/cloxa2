/**
 * Map RPC failures to friendly Dutch copy. Pure so it's unit-testable
 * without a DOM: no `t()` calls here — callers translate the returned key.
 */
import { RpcError } from "@cloxa/db/errors";

export type ClockErrorKey =
  | "clockErrors.invalidTransition"
  | "clockErrors.notAssigned"
  | "clockErrors.closed"
  | "clockErrors.rateLimited"
  | "clockErrors.network"
  | "clockErrors.unavailable"
  | "clockErrors.staleBuild"
  | "clockErrors.generic";

/** Failures that say nothing about the press itself: keep it and send it later. */
export function isTransientClockError(key: ClockErrorKey): boolean {
  return (
    key === "clockErrors.network" ||
    key === "clockErrors.unavailable" ||
    key === "clockErrors.staleBuild"
  );
}

/**
 * A tab from before a deploy throws Next's `UnrecognizedActionError`. Matched
 * by name: the Next helper throws when this module runs on the server (it is
 * used by `clockAction`), and the class is internal.
 */
export function isStaleBuildError(error: unknown): boolean {
  return error instanceof Error && error.name === "UnrecognizedActionError";
}

/**
 * `error` is `unknown` because it crosses a server action boundary (caught
 * in a try/catch). A lost connection surfaces as a plain `TypeError` there
 * (Chrome "Failed to fetch", Safari "Load failed", Firefox "NetworkError when
 * attempting to fetch resource."), never an `RpcError`. A tab from before a
 * deploy throws `UnrecognizedActionError`.
 */
export function mapClockError(error: unknown): ClockErrorKey {
  if (isStaleBuildError(error)) return "clockErrors.staleBuild";
  if (error instanceof RpcError) {
    if (error.message === "invalid_transition") return "clockErrors.invalidTransition";
    if (error.message === "site_not_assigned") return "clockErrors.notAssigned";
    // The organization was closed (ADR 018): final, never retried or queued.
    if (error.message === "organization_closed") return "clockErrors.closed";
    // 54000 (too many presses in a short time) is a refusal, not an outage. It
    // must not count as transient: a queued press goes through rpc_clock_offline,
    // which does not count live presses, and would be recorded at device time,
    // bypassing the live cap. The screen says the press did not count; it can be
    // repeated (same idempotency key) once the window has passed.
    if (error.code === "54000") return "clockErrors.rateLimited";
    // A business refusal or bad input will not change on retry. Anything else
    // (a 5xx or timeout between Next and the database) is on us, not the press.
    if (error.code === "P0001" || error.code === "42501" || error.code === "22023") {
      return "clockErrors.generic";
    }
    return "clockErrors.unavailable";
  }
  if (isTypeError(error)) return "clockErrors.network";
  return "clockErrors.generic";
}

function isTypeError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: unknown }).name === "TypeError"
  );
}

export type CorrectionErrorKey =
  | "correctionForm.tooOld"
  | "correctionForm.inFuture"
  | "correctionForm.invalidSequence"
  | "correctionForm.timeConflict"
  | "correctionForm.tooManyPending"
  | "correctionForm.rateLimited"
  | "correctionForm.validationError"
  | "correctionForm.genericError";

export function mapCorrectionError(error: unknown): CorrectionErrorKey {
  if (error instanceof RpcError) {
    if (error.code === "54000") return "correctionForm.rateLimited";
    switch (error.message) {
      case "target_too_old":
      case "proposed_time_too_old":
        return "correctionForm.tooOld";
      case "proposed_time_in_future":
        return "correctionForm.inFuture";
      case "invalid_sequence":
        return "correctionForm.invalidSequence";
      case "proposed_time_conflict":
        return "correctionForm.timeConflict";
      case "too_many_pending":
        return "correctionForm.tooManyPending";
      case "invalid_proposal":
      case "invalid_proposed_time":
      case "invalid_targets":
      case "invalid_reason":
      case "invalid_kind":
      case "target_not_effective":
        return "correctionForm.validationError";
      default:
        return "correctionForm.genericError";
    }
  }
  return "correctionForm.genericError";
}

export type WithdrawErrorKey = "questions.alreadyDecided" | "questions.withdrawFailed";

/** Withdrawing fails mostly because a manager decided a moment earlier. */
export function mapWithdrawError(error: unknown): WithdrawErrorKey {
  if (error instanceof RpcError && error.message === "correction_not_pending") {
    return "questions.alreadyDecided";
  }
  return "questions.withdrawFailed";
}
