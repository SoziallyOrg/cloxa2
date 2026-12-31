import { describe, expect, it } from "vitest";

import {
  classifyScheduleVersions,
  daysWithChange,
  nextWeeklyStart,
  pickEditorBase,
  weeklyVersions,
} from "./versions";

const TODAY = "2026-12-11";
const v = (valid_from: string, version: number) => ({ valid_from, version });

describe("pickEditorBase", () => {
  it("has no base when there are no versions", () => {
    expect(pickEditorBase([], TODAY, "2026-12-14")).toEqual({
      base: null,
      plannedFrom: null,
      defaultValidFrom: "2026-12-14",
    });
  });

  it("uses the version in force when there are only past versions", () => {
    const rows = [v("2026-01-01", 1), v("2026-06-01", 2)];
    const result = pickEditorBase(rows, TODAY, "2026-12-14");
    expect(result.base).toMatchObject(v("2026-06-01", 2));
    expect(result.plannedFrom).toBeNull();
    expect(result.defaultValidFrom).toBe("2026-12-14");
  });

  it("prefills from a planned future version and defaults to its date", () => {
    const rows = [v("2026-01-01", 1), v("2027-01-04", 2)];
    const result = pickEditorBase(rows, TODAY, "2026-12-14");
    expect(result.base).toMatchObject(v("2027-01-04", 2));
    expect(result.plannedFrom).toBe("2027-01-04");
    expect(result.defaultValidFrom).toBe("2027-01-04");
  });

  it("takes the higher version when two start on the same planned date", () => {
    const rows = [v("2027-01-04", 1), v("2027-01-04", 2)];
    expect(pickEditorBase(rows, TODAY, "x").base).toMatchObject(v("2027-01-04", 2));
  });

  it("counts a version starting today as in force", () => {
    const rows = [v("2026-01-01", 1), v(TODAY, 2)];
    expect(pickEditorBase(rows, TODAY, "x").base).toMatchObject(v(TODAY, 2));
  });
});

describe("classifyScheduleVersions", () => {
  it("splits planned, current and previous, newest first", () => {
    const result = classifyScheduleVersions(
      [v("2026-01-01", 1), v("2027-01-04", 3), v("2026-06-01", 2)],
      TODAY,
    );
    expect(result.map((row) => [row.valid_from, row.status])).toEqual([
      ["2027-01-04", "planned"],
      ["2026-06-01", "current"],
      ["2026-01-01", "previous"],
    ]);
  });

  it("marks the lower of two versions on the same date as replaced", () => {
    const result = classifyScheduleVersions(
      [v("2026-06-01", 1), v("2026-06-01", 2), v("2026-01-01", 3)],
      TODAY,
    );
    expect(result.map((row) => [row.version, row.status])).toEqual([
      [2, "current"],
      [1, "replaced"],
      [3, "previous"],
    ]);
  });

  it("marks a replaced planned version too", () => {
    const result = classifyScheduleVersions(
      [v("2027-01-04", 1), v("2027-01-04", 2)],
      TODAY,
    );
    expect(result.map((row) => row.status)).toEqual(["planned", "replaced"]);
  });
});

describe("one-day changes", () => {
  const rows = [
    { ...v("2026-01-01", 1), day_change: false },
    // A day off next week.
    { ...v("2026-12-16", 2), day_change: true },
  ];

  it("does not announce a future day off as a new schedule", () => {
    const result = pickEditorBase(weeklyVersions(rows), TODAY, "2026-12-14");
    expect(result.plannedFrom).toBeNull();
    expect(result.base).toMatchObject(v("2026-01-01", 1));
  });

  it("names the days that keep their own arrangement once, in order", () => {
    expect(
      daysWithChange(rows, [
        { date: "2026-12-24", blocks: [] },
        { date: "2026-12-16", blocks: [] },
      ]),
    ).toEqual(["2026-12-16", "2026-12-24"]);
  });
});

describe("nextWeeklyStart", () => {
  const starts = ["2027-01-04", "2026-06-01", "2026-12-01"];

  it("finds the schedule that takes over, planned or already in force", () => {
    expect(nextWeeklyStart(starts, "2026-12-14")).toBe("2027-01-04");
    expect(nextWeeklyStart(starts, "2026-11-01")).toBe("2026-12-01");
  });

  it("is null when nothing later exists, or only one from the same day", () => {
    expect(nextWeeklyStart(starts, "2027-01-04")).toBeNull();
  });
});
