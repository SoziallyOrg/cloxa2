import { describe, expect, it } from "vitest";

import {
  blocksForOpenShift,
  plannedEndForClosedShift,
  plannedEndForOpenShift,
} from "./open-shift";

const at = (iso: string) => Date.parse(iso);

describe("open shift blocks", () => {
  const night = {
    start: at("2026-09-28T21:30:00+02:00"),
    end: at("2026-09-29T06:00:00+02:00"),
  };
  const day = {
    start: at("2026-09-29T08:00:00+02:00"),
    end: at("2026-09-29T16:30:00+02:00"),
  };

  it("finds yesterday's overnight block for a night shift", () => {
    const startedAt = at("2026-09-28T21:30:00+02:00");
    expect(plannedEndForOpenShift(startedAt, [night, day])).toBe(night.end);
  });

  it("finds today's block for a day shift, not last night's", () => {
    const startedAt = at("2026-09-29T08:05:00+02:00");
    expect(blocksForOpenShift(startedAt, [night, day])).toEqual([day]);
  });

  it("is null without a schedule", () => {
    expect(plannedEndForOpenShift(at("2026-09-29T08:05:00+02:00"), [])).toBeNull();
  });

  it("does not chain a night block onto the next day's 08:00 block", () => {
    // Clocked in late in the night block; the morning block is within the
    // early-start margin and only 2h after the night block ends.
    const startedAt = at("2026-09-29T05:00:00+02:00");
    expect(blocksForOpenShift(startedAt, [night, day])).toEqual([night]);
    expect(plannedEndForOpenShift(startedAt, [day, night])).toBe(night.end);
  });
});

describe("open shift on the split template (08:00–12:00 + 12:30–16:30)", () => {
  const morning = {
    id: "b1",
    start: at("2026-09-29T08:00:00+02:00"),
    end: at("2026-09-29T12:00:00+02:00"),
  };
  const afternoon = {
    id: "b2",
    start: at("2026-09-29T12:30:00+02:00"),
    end: at("2026-09-29T16:30:00+02:00"),
  };

  it.each(["2026-09-29T07:55:00+02:00", "2026-09-29T08:00:00+02:00"])(
    "ends at 16:30 for a continuous shift from %s",
    (iso) => {
      expect(plannedEndForOpenShift(at(iso), [morning, afternoon])).toBe(afternoon.end);
      // Unsorted input, and the caller's own block type comes back.
      expect(blocksForOpenShift(at(iso), [afternoon, morning])).toEqual([
        morning,
        afternoon,
      ]);
    },
  );

  it("matches only the afternoon block for a new shift after a 12:00 clock-out", () => {
    const startedAt = at("2026-09-29T12:25:00+02:00");
    expect(blocksForOpenShift(startedAt, [morning, afternoon])).toEqual([afternoon]);
    expect(plannedEndForOpenShift(startedAt, [morning, afternoon])).toBe(afternoon.end);
  });

  it("does not chain a block after a gap of more than 3 hours", () => {
    const evening = {
      id: "b3",
      start: at("2026-09-29T19:31:00+02:00"),
      end: at("2026-09-29T22:00:00+02:00"),
    };
    const startedAt = at("2026-09-29T08:00:00+02:00");
    expect(blocksForOpenShift(startedAt, [morning, afternoon, evening])).toEqual([
      morning,
      afternoon,
    ]);
  });
});

describe("plannedEndForClosedShift", () => {
  const morning = {
    start: at("2026-09-29T08:00:00+02:00"),
    end: at("2026-09-29T12:00:00+02:00"),
  };
  const afternoon = {
    start: at("2026-09-29T13:00:00+02:00"),
    end: at("2026-09-29T17:00:00+02:00"),
  };
  const night = {
    start: at("2026-09-28T22:00:00+02:00"),
    end: at("2026-09-29T06:00:00+02:00"),
  };

  it("takes the end of a split day worked in one go", () => {
    const startedAt = at("2026-09-29T07:55:00+02:00");
    expect(plannedEndForClosedShift(startedAt, [morning, afternoon])).toBe(
      afternoon.end,
    );
  });

  it("does not stretch a night shift into the next day's block", () => {
    const startedAt = at("2026-09-28T21:58:00+02:00");
    expect(plannedEndForClosedShift(startedAt, [night, morning, afternoon])).toBe(
      night.end,
    );
  });

  it("ignores a block earlier that day once it was over", () => {
    const startedAt = at("2026-09-29T12:58:00+02:00");
    expect(plannedEndForClosedShift(startedAt, [morning, afternoon])).toBe(
      afternoon.end,
    );
  });

  it("is null without a matching block", () => {
    expect(plannedEndForClosedShift(at("2026-09-29T19:00:00+02:00"), [morning])).toBe(
      null,
    );
  });
});
