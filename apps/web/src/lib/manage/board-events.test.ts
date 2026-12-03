import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { openShiftRows, startsMidShift, type BoardEventRow } from "./board-events";

let counter = 0;
function row(type: string, occurredAt: string): BoardEventRow {
  counter += 1;
  return {
    id: `e${counter}`,
    type,
    occurred_at: occurredAt,
    employee_id: "emp",
    site_id: "site",
    source: "app",
    supersedes_event_id: null,
    correction_id: null,
    offline: false,
  };
}

describe("openShiftRows", () => {
  it("returns the events of a shift left open", () => {
    const rows = [
      row("clock_in", "2026-11-23T08:00:00Z"),
      row("clock_out", "2026-11-23T16:00:00Z"),
      row("clock_in", "2026-11-27T08:00:00Z"),
      row("break_start", "2026-11-27T12:00:00Z"),
    ];
    expect(openShiftRows(rows).map((r) => r.type)).toEqual(["clock_in", "break_start"]);
  });

  it("returns nothing when the last shift is closed", () => {
    const rows = [
      row("clock_in", "2026-11-23T08:00:00Z"),
      row("clock_out", "2026-11-23T16:00:00Z"),
    ];
    expect(openShiftRows(rows)).toEqual([]);
  });
});

describe("startsMidShift", () => {
  it("is true without events or when the first one is not a clock-in", () => {
    expect(startsMidShift([])).toBe(true);
    expect(startsMidShift([row("clock_out", "2026-11-30T08:00:00Z")])).toBe(true);
  });

  it("is false when history starts with a clock-in", () => {
    expect(startsMidShift([row("clock_in", "2026-11-30T08:00:00Z")])).toBe(false);
  });
});
