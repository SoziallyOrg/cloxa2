import { describe, expect, it } from "vitest";

import { parseListParams } from "@/lib/list/filter-state";

import { hasWeekMark, WEEK_SHOWS, type WeekCell } from "./week";

function cell(over: Partial<WeekCell> = {}): WeekCell {
  return {
    key: "2026-12-07",
    workedMs: 0,
    plannedMs: 0,
    deltaMs: null,
    edited: false,
    open: false,
    stopMissing: false,
    long: false,
    missing: false,
    ...over,
  };
}

describe("hasWeekMark", () => {
  const cells = [cell(), cell({ missing: true }), cell({ edited: true })];

  it("shows everybody without a filter", () => {
    expect(hasWeekMark([], null)).toBe(true);
  });

  it("keeps people with at least one day that has the mark", () => {
    expect(hasWeekMark(cells, "missing")).toBe(true);
    expect(hasWeekMark(cells, "edited")).toBe(true);
    expect(hasWeekMark(cells, "open")).toBe(false);
    expect(hasWeekMark(cells, "long")).toBe(false);
  });

  it("only accepts the listed marks from the URL", () => {
    const spec = { toon: { kind: "enum", values: WEEK_SHOWS } } as const;
    expect(parseListParams(spec, { toon: "missing" }).toon).toBe("missing");
    expect(parseListParams(spec, { toon: "Anna" }).toon).toBeNull();
  });
});
