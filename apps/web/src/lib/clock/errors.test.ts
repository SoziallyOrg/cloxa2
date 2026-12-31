import { describe, expect, it } from "vitest";

import { RpcError } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import {
  isTransientClockError,
  mapClockError,
  mapCorrectionError,
  mapWithdrawError,
} from "./errors";

class UnrecognizedActionError extends Error {
  override name = "UnrecognizedActionError";
}

function rpcError(message: string, code = "P0001"): RpcError {
  return new RpcError("rpc_clock", { message, code });
}

describe("mapClockError", () => {
  it("says a closed organization is final, not a hiccup", () => {
    expect(mapClockError(rpcError("organization_closed", "55000"))).toBe(
      "clockErrors.closed",
    );
    expect(isTransientClockError("clockErrors.closed")).toBe(false);
  });

  it("maps an invalid transition", () => {
    expect(mapClockError(rpcError("invalid_transition"))).toBe(
      "clockErrors.invalidTransition",
    );
  });

  it("maps a missing site assignment", () => {
    expect(mapClockError(rpcError("site_not_assigned", "42501"))).toBe(
      "clockErrors.notAssigned",
    );
  });

  it("maps an unrecognised database error to the generic fallback", () => {
    expect(mapClockError(rpcError("idempotency_key_reused", "22023"))).toBe(
      "clockErrors.generic",
    );
  });

  it("maps the rate limit (54000) to its own message, not to an outage", () => {
    expect(mapClockError(rpcError("clock_rate_limited", "54000"))).toBe(
      "clockErrors.rateLimited",
    );
  });

  it("maps a fetch failure to the network message", () => {
    expect(mapClockError(new TypeError("Failed to fetch"))).toBe("clockErrors.network");
  });

  it("maps any TypeError to the network message, whatever the browser says", () => {
    for (const message of [
      "Load failed",
      "NetworkError when attempting to fetch resource.",
      "",
      "terminated",
    ]) {
      expect(mapClockError(new TypeError(message))).toBe("clockErrors.network");
    }
  });

  it("maps a stale build (unknown action after a deploy) to its own result", () => {
    expect(mapClockError(new UnrecognizedActionError("Server Action not found"))).toBe(
      "clockErrors.staleBuild",
    );
  });

  it("maps a non-business database failure to unavailable", () => {
    expect(mapClockError(rpcError("fetch failed", "08006"))).toBe(
      "clockErrors.unavailable",
    );
    expect(mapClockError(rpcError("empty_response", "PGRST"))).toBe(
      "clockErrors.unavailable",
    );
  });

  it("keeps permanent refusals generic", () => {
    const zod = new Error("bad");
    zod.name = "ZodError";
    expect(mapClockError(zod)).toBe("clockErrors.generic");
    expect(mapClockError(rpcError("not_authorized", "42501"))).toBe(
      "clockErrors.generic",
    );
    expect(mapClockError(rpcError("x", "P0001"))).toBe("clockErrors.generic");
  });

  it("only treats the retryable keys as transient", () => {
    expect(isTransientClockError("clockErrors.network")).toBe(true);
    expect(isTransientClockError("clockErrors.unavailable")).toBe(true);
    expect(isTransientClockError("clockErrors.staleBuild")).toBe(true);
    expect(isTransientClockError("clockErrors.generic")).toBe(false);
    // Queued and retried against the same limit would never get through.
    expect(isTransientClockError("clockErrors.rateLimited")).toBe(false);
    expect(isTransientClockError("clockErrors.invalidTransition")).toBe(false);
  });

  it("maps anything else to the generic fallback", () => {
    expect(mapClockError(new Error("boom"))).toBe("clockErrors.generic");
    expect(mapClockError(undefined)).toBe("clockErrors.generic");
  });
});

describe("mapCorrectionError", () => {
  it("maps target age and proposed-time errors", () => {
    expect(mapCorrectionError(rpcError("target_too_old", "22023"))).toBe(
      "correctionForm.tooOld",
    );
    expect(mapCorrectionError(rpcError("proposed_time_too_old", "22023"))).toBe(
      "correctionForm.tooOld",
    );
    expect(mapCorrectionError(rpcError("proposed_time_in_future", "22023"))).toBe(
      "correctionForm.inFuture",
    );
  });

  it("maps a replay failure and the pending-request cap", () => {
    expect(mapCorrectionError(rpcError("invalid_sequence"))).toBe(
      "correctionForm.invalidSequence",
    );
    expect(mapCorrectionError(rpcError("too_many_pending"))).toBe(
      "correctionForm.tooManyPending",
    );
    // Not a dead end: what to do about it.
    expect(t("correctionForm.tooManyPending")).toMatch(/Wacht op een antwoord.*Vragen/);
  });

  it("asks for another time when a registration is already there", () => {
    expect(mapCorrectionError(rpcError("proposed_time_conflict", "22023"))).toBe(
      "correctionForm.timeConflict",
    );
  });

  it("maps the hourly request cap (54000) to its own message", () => {
    expect(mapCorrectionError(rpcError("correction_rate_limited", "54000"))).toBe(
      "correctionForm.rateLimited",
    );
  });

  it("maps validation failures to a friendly validation message", () => {
    expect(mapCorrectionError(rpcError("invalid_proposal", "22023"))).toBe(
      "correctionForm.validationError",
    );
  });

  it("falls back to the generic message for anything else", () => {
    expect(mapCorrectionError(new Error("boom"))).toBe("correctionForm.genericError");
  });
});

describe("mapWithdrawError", () => {
  it("says the question was already decided when it is no longer pending", () => {
    expect(mapWithdrawError(rpcError("correction_not_pending", "55000"))).toBe(
      "questions.alreadyDecided",
    );
  });

  it("falls back to the generic withdraw message for anything else", () => {
    expect(mapWithdrawError(rpcError("not_authorized", "42501"))).toBe(
      "questions.withdrawFailed",
    );
    expect(mapWithdrawError(new Error("boom"))).toBe("questions.withdrawFailed");
  });
});
