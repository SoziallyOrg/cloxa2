import { describe, expect, it } from "vitest";

import {
  clockSpanMs,
  isForgottenShift,
  LONG_OPEN_SHIFT_MS,
  recordedMs,
  shiftsOfToday,
  workedMs,
} from "./counting";
import { deriveShifts } from "./shifts";
import { makeEvent } from "./test-support";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (iso: string) => Date.parse(iso);

/** One person's shifts from "type time" pairs. */
const shifts = (...events: [Parameters<typeof makeEvent>[0]["type"], string][]) =>
  deriveShifts(
    events.map(([type, iso], index) =>
      makeEvent({ id: String(index), type, occurredAt: at(iso) }),
    ),
  );

describe("the minute that is shown", () => {
  it("drops the seconds of a start and a stop alike", () => {
    expect(clockSpanMs(at("2026-12-07T07:00:40Z"), at("2026-12-07T07:01:10Z"))).toBe(
      MINUTE,
    );
    expect(clockSpanMs(at("2026-12-07T07:00:01Z"), at("2026-12-07T07:00:59Z"))).toBe(0);
    expect(clockSpanMs(at("2026-12-07T08:00:00Z"), at("2026-12-07T07:00:00Z"))).toBe(0);
  });

  it("makes the net time what you work out from the times on the screen", () => {
    // 08:00–16:30 with a break 12:00–12:30: 8 hours, whatever the seconds.
    const [shift] = shifts(
      ["clock_in", "2026-12-07T07:00:50Z"],
      ["break_start", "2026-12-07T11:00:05Z"],
      ["break_end", "2026-12-07T11:30:55Z"],
      ["clock_out", "2026-12-07T15:30:10Z"],
    );
    expect(shift).toMatchObject({
      grossMs: 8.5 * HOUR,
      breakMs: HOUR / 2,
      netMs: 8 * HOUR,
      // The recorded times themselves stay exact.
      start: at("2026-12-07T07:00:50Z"),
      end: at("2026-12-07T15:30:10Z"),
    });
  });
});

describe("workedMs", () => {
  const start = "2026-12-07T07:00:40Z";

  it("counts an open shift up to now, in the same minutes", () => {
    const [shift] = shifts(["clock_in", start]);
    expect(workedMs(shift!, at("2026-12-07T09:30:10Z"))).toBe(2.5 * HOUR);
  });

  it("stands still during a break", () => {
    const [shift] = shifts(
      ["clock_in", start],
      ["break_start", "2026-12-07T09:00:00Z"],
      ["break_end", "2026-12-07T09:15:00Z"],
      ["break_start", "2026-12-07T11:00:00Z"],
    );
    const paused = 4 * HOUR - 15 * MINUTE;
    expect(workedMs(shift!, at("2026-12-07T11:00:30Z"))).toBe(paused);
    expect(workedMs(shift!, at("2026-12-07T12:00:00Z"))).toBe(paused);
  });

  it("counts nothing for a forgotten stop, and does not before 16 hours", () => {
    const [shift] = shifts(["clock_in", start]);
    const limit = at(start) + LONG_OPEN_SHIFT_MS;
    expect(isForgottenShift(shift!, limit)).toBe(false);
    expect(workedMs(shift!, limit)).toBe(16 * HOUR);
    expect(isForgottenShift(shift!, limit + 1)).toBe(true);
    expect(workedMs(shift!, limit + 1)).toBe(0);
  });

  it("counts a finished shift whatever its length: it has a stop", () => {
    const [shift] = shifts(["clock_in", start], ["clock_out", "2026-12-08T07:00:00Z"]);
    expect(workedMs(shift!, at("2026-12-20T00:00:00Z"))).toBe(24 * HOUR);
  });
});

describe("recordedMs", () => {
  it("has no number before the stop", () => {
    const [open] = shifts(
      ["clock_in", "2026-12-07T07:00:00Z"],
      ["break_start", "2026-12-07T11:00:00Z"],
    );
    expect(recordedMs(open!)).toBe(0);
  });
});

describe("shiftsOfToday", () => {
  it("keeps a night shift while it runs, and leaves it to yesterday once it ended", () => {
    const night: Parameters<typeof shifts>[0] = ["clock_in", "2026-12-06T21:00:00Z"];
    const running = shifts(night);
    expect(shiftsOfToday(running, at("2026-12-07T01:00:00Z"))).toHaveLength(1);
    const ended = shifts(night, ["clock_out", "2026-12-07T05:00:00Z"]);
    expect(shiftsOfToday(ended, at("2026-12-07T05:01:00Z"))).toHaveLength(0);
  });

  it("leaves out a forgotten stop", () => {
    const forgotten = shifts(["clock_in", "2026-12-05T07:00:00Z"]);
    expect(shiftsOfToday(forgotten, at("2026-12-07T08:00:00Z"))).toHaveLength(0);
  });
});
