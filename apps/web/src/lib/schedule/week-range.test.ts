import { describe, expect, it } from "vitest";

import {
  hoursWeekHref,
  mondayOfWeek,
  nextWeekRange,
  planRanges,
  thisWeekRange,
  upcomingWeeks,
  weekRangeLabel,
} from "./week-range";

import { countWorkingDaysUntil } from "./lead-time";

describe("mondayOfWeek", () => {
  it("is itself on a Monday", () => {
    expect(mondayOfWeek("2026-09-28")).toBe("2026-09-28");
  });

  it("goes back to Monday from mid-week", () => {
    expect(mondayOfWeek("2026-10-01")).toBe("2026-09-28");
  });

  it("goes back to Monday from Sunday", () => {
    expect(mondayOfWeek("2026-10-04")).toBe("2026-09-28");
  });
});

describe("thisWeekRange", () => {
  it("spans Monday to Sunday", () => {
    expect(thisWeekRange("2026-10-01")).toEqual({
      from: "2026-09-28",
      to: "2026-10-04",
    });
  });
});

describe("nextWeekRange", () => {
  it("is the following Monday-Sunday week", () => {
    expect(nextWeekRange("2026-10-01")).toEqual({
      from: "2026-10-05",
      to: "2026-10-11",
    });
  });
});

describe("upcomingWeeks", () => {
  it("shows every day at least 7 working days ahead", () => {
    const weeks = upcomingWeeks("2026-12-27"); // A Sunday: the shortest look ahead.
    expect(weeks).toHaveLength(4);
    expect(weeks[0]).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(countWorkingDaysUntil("2026-12-27", weeks.at(-1)!.to)).toBeGreaterThan(7);
  });
});

describe("planRanges", () => {
  const upcoming = { from: "2026-12-21", to: "2027-01-17" };

  it("is one read on the current week", () => {
    expect(planRanges("2026-12-21", "2026-12-22")).toEqual([upcoming]);
  });

  it("reads an older week on its own", () => {
    expect(planRanges("2026-12-14", "2026-12-22")).toEqual([
      { from: "2026-12-14", to: "2026-12-20" },
      upcoming,
    ]);
  });

  it("keeps every read short, however old the week is", () => {
    const ranges = planRanges("2025-01-06", "2026-12-22");
    expect(ranges).toEqual([{ from: "2025-01-06", to: "2025-01-12" }, upcoming]);
    for (const { from, to } of ranges) {
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      expect(days).toBeLessThanOrEqual(92);
    }
  });
});

describe("weekRangeLabel", () => {
  it("names the month once, and leaves this year out", () => {
    expect(weekRangeLabel("2026-12-14", "2026-12-22")).toBe("14 – 20 dec");
    expect(weekRangeLabel("2026-09-28", "2026-12-22")).toBe("28 sep – 4 okt");
  });

  it("says the year when it is another one, or when the week holds two", () => {
    expect(weekRangeLabel("2025-12-15", "2026-01-05")).toBe("15 – 21 dec 2025");
    expect(weekRangeLabel("2026-12-28", "2026-12-30")).toBe("28 dec 2026 – 3 jan 2027");
  });
});

describe("hoursWeekHref", () => {
  it("returns to the Monday of the day's week", () => {
    expect(hoursWeekHref("2026-10-01")).toBe("/app/uren?week=2026-09-28");
    expect(hoursWeekHref("2026-09-28")).toBe("/app/uren?week=2026-09-28");
    expect(hoursWeekHref("2026-10-04")).toBe("/app/uren?week=2026-09-28");
  });

  it("falls back to the current week for anything that is not a real day", () => {
    expect(hoursWeekHref(null)).toBe("/app/uren");
    expect(hoursWeekHref("morgen")).toBe("/app/uren");
    expect(hoursWeekHref("2026-02-30")).toBe("/app/uren");
  });
});
