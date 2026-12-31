import { describe, expect, it } from "vitest";

import type { Shift } from "@cloxa/domain";

import { resultingShiftLabel } from "./shift-label";

function shift(start: string, end: string | null): Shift {
  const startMs = Date.parse(start);
  const endMs = end === null ? null : Date.parse(end);
  return {
    start: startMs,
    end: endMs,
    breaks: [],
    grossMs: 0,
    breakMs: 0,
    netMs: 0,
    open: endMs === null,
    openBreak: false,
    overnight: false,
    edited: true,
    hasOffline: false,
    offlineSkewMs: null,
  };
}

describe("resultingShiftLabel", () => {
  it("is null without a reliable shift", () => {
    expect(resultingShiftLabel([])).toBeNull();
  });

  it("shows just the times within one day", () => {
    expect(
      resultingShiftLabel([
        shift("2026-09-28T14:00:00+02:00", "2026-09-28T18:30:00+02:00"),
      ]),
    ).toBe("14:00–18:30");
  });

  it("shows both dates for a shift past midnight", () => {
    const label = resultingShiftLabel([
      shift("2026-09-28T22:00:00+02:00", "2026-09-29T06:30:00+02:00"),
    ])!;
    expect(label).toMatch(/28.*22:00–.*29.*06:30/);
  });

  it("lists every affected shift", () => {
    expect(
      resultingShiftLabel([
        shift("2026-09-28T08:00:00+02:00", "2026-09-28T12:15:00+02:00"),
        shift("2026-09-28T14:00:00+02:00", null),
      ]),
    ).toBe("08:00–12:15, 14:00–nog bezig");
  });
});
