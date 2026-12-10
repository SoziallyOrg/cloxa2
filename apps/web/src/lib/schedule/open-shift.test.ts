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
