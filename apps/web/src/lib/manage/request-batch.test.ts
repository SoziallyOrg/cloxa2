import { describe, expect, it } from "vitest";

import {
  DAY_MS,
  earliestTargetMs,
  eventsInWindow,
  mapWithLimit,
  windowSpans,
} from "./request-batch";

const iso = (ms: number) => new Date(ms).toISOString();
const BASE = Date.UTC(2026, 8, 20, 12);

describe("earliestTargetMs", () => {
  const known = new Map([
    ["a", iso(BASE + 5000)],
    ["b", iso(BASE)],
  ]);

  it("picks the earliest known target", () => {
    expect(earliestTargetMs(["a", "b", "zzz"], known)).toBe(BASE);
  });

  it("is null when no target is known", () => {
    expect(earliestTargetMs(["zzz"], known)).toBeNull();
    expect(earliestTargetMs([], known)).toBeNull();
  });
});

describe("windowSpans", () => {
  it("merges overlapping windows of one employee and keeps employees apart", () => {
    const spans = windowSpans([
      { id: "1", employeeId: "e1", anchorMs: BASE },
      { id: "2", employeeId: "e1", anchorMs: BASE + 1.5 * DAY_MS },
      { id: "3", employeeId: "e2", anchorMs: BASE + 9 * DAY_MS },
    ]);
    expect(spans).toEqual([
      { employeeId: "e1", fromMs: BASE - DAY_MS, toMs: BASE + 2.5 * DAY_MS },
      { employeeId: "e2", fromMs: BASE + 8 * DAY_MS, toMs: BASE + 10 * DAY_MS },
    ]);
  });

  it("does not read the weeks between requests that are far apart", () => {
    const spans = windowSpans([
      { id: "1", employeeId: "e1", anchorMs: BASE + 60 * DAY_MS },
      { id: "2", employeeId: "e1", anchorMs: BASE },
    ]);
    expect(spans).toEqual([
      { employeeId: "e1", fromMs: BASE - DAY_MS, toMs: BASE + DAY_MS },
      { employeeId: "e1", fromMs: BASE + 59 * DAY_MS, toMs: BASE + 61 * DAY_MS },
    ]);
  });
});

describe("mapWithLimit", () => {
  it("keeps the order and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapWithLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5 - n));
      running -= 1;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBe(3);
  });

  it("handles no items", async () => {
    expect(await mapWithLimit([], 3, async (n: number) => n)).toEqual([]);
  });
});

describe("eventsInWindow", () => {
  const events = [
    { employee_id: "e1", occurred_at: iso(BASE - DAY_MS - 1) },
    { employee_id: "e1", occurred_at: iso(BASE - DAY_MS) },
    { employee_id: "e2", occurred_at: iso(BASE) },
    { employee_id: "e1", occurred_at: iso(BASE + DAY_MS) },
    { employee_id: "e1", occurred_at: iso(BASE + DAY_MS + 1) },
  ];

  it("keeps the employee's events within the inclusive window", () => {
    const got = eventsInWindow(events, { employeeId: "e1", anchorMs: BASE });
    expect(got).toEqual([events[1], events[3]]);
  });
});
