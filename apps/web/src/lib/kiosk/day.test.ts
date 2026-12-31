import { describe, expect, it } from "vitest";

import type { KioskEventRow } from "@cloxa/db";

import { ownDay, tileTime } from "./day";

const HOUR = 3600_000;
/** Sunday 27 December 2026, 14:32 in Brussels. */
const NOW = Date.parse("2026-12-27T13:32:00Z");
const WEEK_START = "2026-12-20T23:00:00Z";

function events(
  ...rows: readonly (readonly [KioskEventRow["type"], string, true?])[]
): KioskEventRow[] {
  return rows.map(([type, at, corrected]) => ({
    type,
    at,
    corrected: corrected === true,
  }));
}

const MORNING = events(
  ["clock_in", "2026-12-27T07:02:00Z"],
  ["break_start", "2026-12-27T11:00:00Z"],
  ["break_end", "2026-12-27T11:30:00Z"],
);

describe("tileTime", () => {
  it("shows nothing on a tablet without times, or for someone who did not work today", () => {
    expect(tileTime(null, NOW)).toBeNull();
    expect(tileTime([], NOW)).toBeNull();
  });

  it("counts up to now, without the break", () => {
    expect(tileTime(MORNING, NOW)).toEqual({ workedMs: 6 * HOUR, stoppedAt: null });
  });

  it("stands still during a break", () => {
    const paused = MORNING.slice(0, 2);
    expect(tileTime(paused, NOW)?.workedMs).toBe(
      tileTime(paused, NOW + HOUR)?.workedMs,
    );
  });

  it("adds two shifts of one day and says when the last one stopped", () => {
    const two = events(
      ["clock_in", "2026-12-27T07:00:00Z"],
      ["clock_out", "2026-12-27T09:00:00Z"],
      ["clock_in", "2026-12-27T10:00:00Z"],
      ["clock_out", "2026-12-27T11:30:00Z"],
    );
    expect(tileTime(two, NOW)).toEqual({
      workedMs: 3.5 * HOUR,
      stoppedAt: Date.parse("2026-12-27T11:30:00Z"),
    });
  });

  it("keeps a night shift that is still going on", () => {
    const night = Date.parse("2026-12-27T01:00:00Z");
    expect(
      tileTime(events(["clock_in", "2026-12-26T21:00:00Z"]), night)?.workedMs,
    ).toBe(4 * HOUR);
  });

  it("does not put a forgotten stop on the shared screen", () => {
    expect(tileTime(events(["clock_in", "2026-12-25T07:00:00Z"]), NOW)).toBeNull();
  });
});

describe("ownDay", () => {
  const day = (rows: KioskEventRow[], state: "off" | "working" | "on_break") =>
    ownDay({ weekStart: WEEK_START, events: rows }, state, NOW);

  it("has today and the week, with nothing to look at", () => {
    const rows = [
      ...events(
        ["clock_in", "2026-12-20T08:00:00Z"],
        ["clock_out", "2026-12-20T12:00:00Z"],
        ["clock_in", "2026-12-22T08:00:00Z"],
        ["clock_out", "2026-12-22T12:00:00Z"],
      ),
      ...MORNING,
    ];
    expect(day(rows, "working")).toEqual({
      since: Date.parse("2026-12-27T07:02:00Z"),
      startedAt: Date.parse("2026-12-27T07:02:00Z"),
      stoppedAt: null,
      breakMs: HOUR / 2,
      onBreak: false,
      workedMs: 6 * HOUR,
      // Last Sunday belongs to the week before.
      weekMs: 10 * HOUR,
      weekDays: 2,
      notice: null,
    });
  });

  it("says since when a break is going on", () => {
    expect(day(MORNING.slice(0, 2), "on_break").since).toBe(
      Date.parse("2026-12-27T11:00:00Z"),
    );
  });

  it("asks to stop first when the clock still runs since Friday, and counts none of it", () => {
    const result = day(events(["clock_in", "2026-12-25T07:00:00Z"]), "working");
    expect(result.notice).toEqual({
      kind: "forgotten",
      since: Date.parse("2026-12-25T07:00:00Z"),
    });
    expect([result.workedMs, result.weekMs, result.startedAt]).toEqual([0, 0, null]);
  });

  it("points at a stop that came a day late, until it is corrected", () => {
    const late = events(
      ["clock_in", "2026-12-26T07:00:00Z"],
      ["clock_out", "2026-12-27T07:30:00Z"],
    );
    expect(day(late, "off").notice).toEqual({
      kind: "long",
      start: Date.parse("2026-12-26T07:00:00Z"),
      end: Date.parse("2026-12-27T07:30:00Z"),
    });
    const corrected = events(
      ["clock_in", "2026-12-26T07:00:00Z"],
      ["clock_out", "2026-12-26T23:30:00Z", true],
    );
    expect(day(corrected, "off").notice).toBeNull();
  });

  it("is empty for someone who has not worked yet", () => {
    expect(day([], "off")).toMatchObject({
      since: null,
      startedAt: null,
      workedMs: 0,
      weekDays: 0,
      notice: null,
    });
  });
});
