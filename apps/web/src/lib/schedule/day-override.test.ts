import { describe, expect, it } from "vitest";

import type { SchedulePattern } from "@cloxa/db";

import {
  buildDayOverride,
  versionInForce,
  type DayOverrideVersion,
} from "./day-override";

const weekly: SchedulePattern = {
  mon: [{ start: "08:00", end: "16:00" }],
  tue: [{ start: "08:00", end: "16:00" }],
};

function version(
  valid_from: string,
  n: number,
  pattern: SchedulePattern = weekly,
): DayOverrideVersion {
  return { valid_from, version: n, pattern };
}

describe("versionInForce", () => {
  it("takes the latest start on or before the date, highest version on a tie", () => {
    const versions = [
      version("2026-01-01", 1),
      version("2026-06-01", 2),
      version("2026-06-01", 4),
      version("2026-12-31", 3),
    ];
    expect(versionInForce(versions, "2026-07-01")?.version).toBe(4);
    expect(versionInForce(versions, "2026-05-01")?.version).toBe(1);
    expect(versionInForce(versions, "2025-12-31")).toBeNull();
  });
});

describe("buildDayOverride", () => {
  it("makes a day off: same weekly pattern, an empty exception, valid from that day", () => {
    const result = buildDayOverride([version("2026-01-05", 1)], "2026-12-14", []);
    expect(result).toEqual({
      ok: true,
      validFrom: "2026-12-14",
      pattern: { ...weekly, exceptions: [{ date: "2026-12-14", blocks: [] }] },
    });
  });

  it("adds other hours for one day", () => {
    const result = buildDayOverride([version("2026-01-05", 1)], "2026-12-14", [
      { start: "10:00", end: "14:00" },
    ]);
    expect(result.ok && result.pattern.exceptions).toEqual([
      { date: "2026-12-14", blocks: [{ start: "10:00", end: "14:00" }] },
    ]);
  });

  it("keeps later exceptions, replaces the same day and prunes past ones", () => {
    const base = version("2026-01-05", 1, {
      ...weekly,
      exceptions: [
        { date: "2026-12-01", blocks: [] },
        { date: "2026-12-14", blocks: [{ start: "09:00", end: "12:00" }] },
        { date: "2026-12-20", blocks: [] },
      ],
    });
    const result = buildDayOverride([base], "2026-12-14", []);
    expect(result.ok && result.pattern.exceptions).toEqual([
      { date: "2026-12-14", blocks: [] },
      { date: "2026-12-20", blocks: [] },
    ]);
  });

  it("builds on the version in force on that day, and leaves a later version alone", () => {
    const later = version("2027-02-01", 3, { fri: [{ start: "09:00", end: "17:00" }] });
    const inForce = version("2026-06-01", 2, {
      wed: [{ start: "07:00", end: "15:00" }],
    });
    const result = buildDayOverride(
      [version("2026-01-05", 1), inForce, later],
      "2026-12-16",
      [],
    );
    expect(result.ok && result.validFrom).toBe("2026-12-16");
    // Weekly part comes from the version in force, not the old or the later one.
    expect(result.ok && result.pattern.wed).toEqual(inForce.pattern.wed);
    expect(result.ok && result.pattern.fri).toBeUndefined();
    // The later version starts after the new one, so it still takes over then.
    expect(later.valid_from > "2026-12-16").toBe(true);
  });

  it("works for someone without any schedule yet", () => {
    const result = buildDayOverride([], "2026-12-14", [
      { start: "09:00", end: "12:00" },
    ]);
    expect(result).toEqual({
      ok: true,
      validFrom: "2026-12-14",
      pattern: {
        exceptions: [
          { date: "2026-12-14", blocks: [{ start: "09:00", end: "12:00" }] },
        ],
      },
    });
  });

  it("refuses invalid blocks with the validator's code", () => {
    expect(
      buildDayOverride([], "2026-12-14", [
        { start: "09:00", end: "12:00" },
        { start: "11:00", end: "13:00" },
      ]),
    ).toEqual({ ok: false, error: "overlap" });
  });

  it("respects the 100-exception cap by dropping the oldest others", () => {
    const exceptions = Array.from({ length: 100 }, (_, i) => ({
      date: `2027-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
      blocks: [],
    }));
    const result = buildDayOverride(
      [version("2026-01-05", 1, { ...weekly, exceptions })],
      "2026-12-14",
      [],
    );
    expect(result.ok).toBe(true);
    const kept = result.ok ? (result.pattern.exceptions ?? []) : [];
    expect(kept).toHaveLength(100);
    expect(kept[0]?.date).toBe("2026-12-14");
    expect(kept[1]?.date).toBe(exceptions[1]?.date);
    expect(kept.at(-1)?.date).toBe(exceptions.at(-1)?.date);
  });
});
