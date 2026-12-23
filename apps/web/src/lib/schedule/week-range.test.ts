import { describe, expect, it } from "vitest";

import {
  hoursWeekHref,
  mondayOfWeek,
  nextWeekRange,
  thisWeekRange,
  weekRangeLabel,
} from "./week-range";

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
