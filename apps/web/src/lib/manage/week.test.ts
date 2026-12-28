import { describe, expect, it } from "vitest";
import type { ClockEvent } from "@cloxa/domain";
import { brusselsLocalToInstant } from "@cloxa/i18n";

import {
  adjacentPages,
  adjacentWeeks,
  isCorrectableDay,
  mondayOf,
  mondayOfWeekParam,
  pageRange,
  resolvePageEnd,
  resolveWeek,
  retentionHorizon,
  weekCells,
  weekDays,
  weekParam,
  weekTotals,
} from "./week";

const at = (day: string, time: string) => brusselsLocalToInstant(day, time).getTime();

let counter = 0;
function event(
  type: ClockEvent["type"],
  day: string,
  time: string,
  extra: Partial<ClockEvent> = {},
): ClockEvent {
  counter += 1;
  return {
    id: `e${counter}`,
    type,
    occurredAt: at(day, time),
    employeeId: "emp",
    siteId: "site",
    source: "app",
    ...extra,
  };
}

describe("ISO weeks", () => {
  it("finds the Monday and the label", () => {
    expect(mondayOf("2026-12-11")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(weekParam("2026-12-07")).toBe("2026-W50");
    expect(weekParam("2024-12-30")).toBe("2025-W01");
    expect(weekParam("2021-01-04")).toBe("2021-W01");
    expect(weekParam("2020-12-28")).toBe("2020-W53");
  });

  it("parses ?week= and refuses what is no ISO week", () => {
    expect(mondayOfWeekParam("2026-W50")).toBe("2026-12-07");
    expect(mondayOfWeekParam("2025-W01")).toBe("2024-12-30");
    expect(mondayOfWeekParam("2020-W53")).toBe("2020-12-28");
    expect(mondayOfWeekParam("2025-W53")).toBeNull();
    expect(mondayOfWeekParam("2026-W00")).toBeNull();
    expect(mondayOfWeekParam("2026-50")).toBeNull();
    expect(mondayOfWeekParam(undefined)).toBeNull();
  });

  it("lists seven days across the DST change", () => {
    expect(weekDays("2026-10-26")).toEqual([
      "2026-10-26",
      "2026-10-27",
      "2026-10-28",
      "2026-10-29",
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
    ]);
  });
});

describe("bounds", () => {
  const today = "2026-12-11";

  it("falls back to this week for bad, future or too old weeks", () => {
    expect(resolveWeek("2026-W49", today, 5)).toBe("2026-11-30");
    expect(resolveWeek("2026-W52", today, 5)).toBe("2026-12-07");
    expect(resolveWeek("nope", today, 5)).toBe("2026-12-07");
    expect(resolveWeek(undefined, today, 5)).toBe("2026-12-07");
    expect(resolveWeek("2019-W01", today, 5)).toBe("2026-12-07");
    expect(resolveWeek(["2026-W49"], today, 5)).toBe("2026-11-30");
  });

  it("stops paging at this week and at the retention horizon", () => {
    expect(adjacentWeeks("2026-12-07", today, 5).next).toBeNull();
    expect(adjacentWeeks("2026-11-30", today, 5).next).toBe("2026-12-07");
    expect(retentionHorizon(today, 5)).toBe("2021-12-11");
    expect(adjacentWeeks("2021-12-06", today, 5).previous).toBeNull();
    expect(adjacentWeeks("2021-12-13", today, 5).previous).toBe("2021-12-06");
  });

  it("handles 29 February in the horizon", () => {
    expect(retentionHorizon("2028-02-29", 5)).toBe("2023-02-28");
  });
});

describe("person page paging", () => {
  const today = "2026-12-11";

  it("defaults to today and ignores bad values", () => {
    expect(resolvePageEnd(undefined, today, 5)).toBe(today);
    expect(resolvePageEnd("2026-02-30", today, 5)).toBe(today);
    expect(resolvePageEnd("2027-01-01", today, 5)).toBe(today);
    expect(resolvePageEnd("2010-01-01", today, 5)).toBe(today);
    expect(resolvePageEnd("2026-11-20", today, 5)).toBe("2026-11-20");
  });

  it("shows 14 days ending on the chosen day", () => {
    expect(pageRange("2026-12-11")).toEqual({ from: "2026-11-28", to: "2026-12-11" });
  });

  it("pages back to the horizon and forward to today", () => {
    expect(adjacentPages(today, today, 5)).toEqual({
      older: "2026-11-27",
      newer: null,
    });
    expect(adjacentPages("2026-11-27", today, 5).newer).toBe(today);
    expect(adjacentPages("2026-11-20", today, 5).newer).toBe("2026-12-04");
    expect(adjacentPages("2021-12-20", today, 5).older).toBeNull();
  });
});

describe("isCorrectableDay", () => {
  it("needs the correction window and, for leavers, the last working day", () => {
    expect(isCorrectableDay("2026-12-10", "2026-12-11", "2026-10-13", null)).toBe(true);
    expect(isCorrectableDay("2026-10-12", "2026-12-11", "2026-10-13", null)).toBe(
      false,
    );
    expect(
      isCorrectableDay("2026-12-11", "2026-12-11", "2026-10-13", "2026-12-05"),
    ).toBe(false);
    expect(
      isCorrectableDay("2026-12-05", "2026-12-11", "2026-10-13", "2026-12-05"),
    ).toBe(true);
  });
});

describe("weekCells", () => {
  const monday = "2026-12-07";
  const days = weekDays(monday);
  const now = at("2026-12-10", "12:00");
  const block = (day: string, from: string, to: string) => ({
    start: at(day, from),
    end: at(day, to),
  });

  it("tallies worked against planned for a finished day", () => {
    const [mon] = weekCells({
      days,
      events: [
        event("clock_in", monday, "08:00"),
        event("break_start", monday, "12:00"),
        event("break_end", monday, "12:30"),
        event("clock_out", monday, "16:30"),
      ],
      blocks: [block(monday, "08:00", "16:00")],
      now,
    });
    expect(mon).toMatchObject({
      workedMs: 8 * 3600_000,
      plannedMs: 8 * 3600_000,
      deltaMs: 0,
      edited: false,
      open: false,
      long: false,
      missing: false,
    });
  });

  it("marks a corrected day, an open day and a missing day", () => {
    const cells = weekCells({
      days,
      events: [
        event("clock_in", "2026-12-07", "08:00", { source: "correction" }),
        event("clock_out", "2026-12-07", "16:00", { source: "correction" }),
        event("clock_in", "2026-12-08", "08:00"),
      ],
      blocks: [
        block("2026-12-07", "08:00", "16:00"),
        block("2026-12-09", "08:00", "16:00"),
      ],
      now,
    });
    expect(cells[0]!.edited).toBe(true);
    expect(cells[1]).toMatchObject({
      open: true,
      stopMissing: true,
      workedMs: 0,
      deltaMs: null,
    });
    expect(cells[2]).toMatchObject({ missing: true, deltaMs: -8 * 3600_000 });
  });

  it("flags a long shift but not a corrected one", () => {
    const cells = weekCells({
      days,
      events: [
        event("clock_in", "2026-12-07", "08:00"),
        event("clock_out", "2026-12-07", "20:30"),
        event("clock_in", "2026-12-08", "08:00"),
        event("clock_out", "2026-12-08", "20:30", { source: "correction" }),
      ],
      blocks: [],
      now,
    });
    expect(cells[0]!.long).toBe(true);
    expect(cells[1]!.long).toBe(false);
  });

  it("shows today's running time and no deviation yet, future days only the plan", () => {
    const cells = weekCells({
      days,
      events: [event("clock_in", "2026-12-10", "08:00")],
      blocks: [
        block("2026-12-10", "08:00", "16:00"),
        block("2026-12-11", "08:00", "16:00"),
      ],
      now,
    });
    expect(cells[3]).toMatchObject({
      open: true,
      workedMs: 4 * 3600_000,
      deltaMs: null,
    });
    expect(cells[4]).toMatchObject({ plannedMs: 8 * 3600_000, missing: false });
  });

  it("keeps a night shift on the day it started", () => {
    const [mon, tue] = weekCells({
      days,
      events: [
        event("clock_in", "2026-12-07", "22:00"),
        event("clock_out", "2026-12-08", "06:00"),
      ],
      blocks: [],
      now,
    });
    expect(mon!.workedMs).toBe(8 * 3600_000);
    expect(tue!.workedMs).toBe(0);
  });

  it("keeps a night shift of a past week on its Sunday, clock-out after midnight", () => {
    const sunday = "2026-11-29";
    const cells = weekCells({
      days: weekDays("2026-11-23"),
      events: [
        event("clock_in", sunday, "22:00"),
        event("clock_out", "2026-11-30", "06:00"),
      ],
      blocks: [block(sunday, "22:00", "23:59")],
      now,
    });
    expect(cells[6]).toMatchObject({ workedMs: 8 * 3600_000, open: false });
    expect(cells.slice(0, 6).every((cell) => cell.workedMs === 0)).toBe(true);
  });

  it("adds up the totals", () => {
    const cells = weekCells({
      days,
      events: [event("clock_in", monday, "08:00"), event("clock_out", monday, "12:00")],
      blocks: [block(monday, "08:00", "16:00")],
      now,
    });
    expect(weekTotals(cells)).toEqual({
      workedMs: 4 * 3600_000,
      plannedMs: 8 * 3600_000,
    });
  });
});
