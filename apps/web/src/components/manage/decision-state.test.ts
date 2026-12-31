import { describe, expect, it } from "vitest";

import { isOutdatedDecision, nextRequestId } from "./decision-state";

describe("isOutdatedDecision", () => {
  it("is true when the day's registrations changed", () => {
    expect(isOutdatedDecision("manageVragen.errorStale")).toBe(true);
    expect(isOutdatedDecision("manageVragen.errorInvalidSequence")).toBe(true);
    expect(isOutdatedDecision("manageVragen.errorConflict")).toBe(true);
  });

  it("is false for other refusals and for none", () => {
    expect(isOutdatedDecision("manageVragen.errorSelfDecision")).toBe(false);
    expect(isOutdatedDecision("manageVragen.errorSiteInactive")).toBe(false);
    expect(isOutdatedDecision("errors.noConnection")).toBe(false);
    expect(isOutdatedDecision(undefined)).toBe(false);
  });
});

describe("nextRequestId", () => {
  it("is the request that takes its place", () => {
    expect(nextRequestId(["a", "b", "c"], "a")).toBe("b");
    expect(nextRequestId(["a", "b", "c"], "b")).toBe("c");
  });

  it("is null for the last one", () => {
    expect(nextRequestId(["a", "b"], "b")).toBeNull();
    expect(nextRequestId(["a"], "a")).toBeNull();
  });

  it("reads through the cards and the table both being there", () => {
    expect(nextRequestId(["a", "b", "a", "b"], "b")).toBeNull();
    expect(nextRequestId(["a", "b", "a", "b"], "a")).toBe("b");
  });

  it("is null for a request that is not listed", () => {
    expect(nextRequestId(["a"], "x")).toBeNull();
  });
});
