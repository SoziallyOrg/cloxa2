import { describe, expect, it } from "vitest";

import type { Shift } from "@cloxa/domain";

import { formatShiftRow } from "./shift-row";

// Monday 28 September, 12:30 in Brussels.
const NOW = Date.UTC(2026, 8, 28, 10, 30, 0);

function shift(overrides: Partial<Shift> = {}): Shift {
  return {
    start: Date.UTC(2026, 8, 28, 6, 0, 0),
    end: Date.UTC(2026, 8, 28, 10, 30, 0),
    breaks: [],
    grossMs: 4.5 * 60 * 60 * 1000,
    breakMs: 30 * 60 * 1000,
    netMs: 4 * 60 * 60 * 1000,
    open: false,
    openBreak: false,
    overnight: false,
    edited: false,
    hasOffline: false,
    offlineSkewMs: null,
    ...overrides,
  };
}

describe("formatShiftRow", () => {
  it("formats a closed shift", () => {
    expect(formatShiftRow(shift(), NOW)).toEqual({
      date: "ma 28 sep",
      range: "08:00–12:30",
      pause: "30 min",
      net: "4 u",
      edited: false,
      offline: false,
      offlineSkew: null,
    });
  });

  it("marks an open shift without an end time", () => {
    const row = formatShiftRow(shift({ end: null, open: true }), NOW);
    expect(row.range).toBe("08:00–nog bezig");
    expect(row.net).toBe("4 u 30 min");
  });

  it("says that the stop is missing after 16 hours, with no number", () => {
    const row = formatShiftRow(
      shift({ end: null, open: true }),
      NOW + 24 * 60 * 60 * 1000,
    );
    expect(row.range).toBe("08:00–stop ontbreekt");
    expect(row.net).toBe("—");
  });

  it("puts the short day before an end on another Brussels day", () => {
    // 08:00 Monday to 08:05 Tuesday (Brussels): not a five-minute shift.
    const row = formatShiftRow(
      shift({
        start: Date.UTC(2026, 8, 28, 6, 0, 0),
        end: Date.UTC(2026, 8, 29, 6, 5, 0),
      }),
      NOW,
    );
    expect(row.range).toBe("08:00–di 29 sep 08:05");
  });

  it("keeps the plain range when the end is on the same Brussels day", () => {
    // 21:00–23:30 Brussels (CEST): same day, no date needed.
    const row = formatShiftRow(
      shift({
        start: Date.UTC(2026, 8, 28, 19, 0, 0),
        end: Date.UTC(2026, 8, 28, 21, 30, 0),
      }),
      NOW,
    );
    expect(row.range).toBe("21:00–23:30");
  });

  it("dates a night shift's end after midnight Brussels time", () => {
    const row = formatShiftRow(
      shift({
        start: Date.UTC(2026, 8, 28, 20, 0, 0),
        end: Date.UTC(2026, 8, 28, 23, 30, 0),
      }),
      NOW,
    );
    expect(row.range).toBe("22:00–di 29 sep 01:30");
  });

  it("carries the edited flag through", () => {
    expect(formatShiftRow(shift({ edited: true }), NOW).edited).toBe(true);
  });

  it("carries the offline flag and the sync delay through", () => {
    const row = formatShiftRow(
      shift({ hasOffline: true, offlineSkewMs: 130 * 60_000 }),
      NOW,
    );
    expect(row.offline).toBe(true);
    expect(row.offlineSkew).toBe("2 u 10 min");
  });
});
