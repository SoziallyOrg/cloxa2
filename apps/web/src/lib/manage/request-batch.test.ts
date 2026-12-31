import { describe, expect, it } from "vitest";

import {
  DAY_MS,
  earliestTargetMs,
  eventsInWindow,
  requestAnchorMs,
  rowsBeforeCorrection,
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

describe("requestAnchorMs", () => {
  const known = new Map([["out", iso(BASE)]]);
  const anchor = (kind: string, proposedMs: number | null, targets = ["out"]) =>
    requestAnchorMs(
      {
        kind,
        target_event_ids: targets,
        proposed:
          proposedMs === null ? {} : { events: [{ occurred_at: iso(proposedMs) }] },
      },
      known,
    );

  it("takes the shift's day for a stop moved back over days", () => {
    expect(anchor("adjust", BASE - 3 * DAY_MS)).toBe(BASE - 3 * DAY_MS);
    expect(anchor("adjust", BASE + 5000)).toBe(BASE);
  });

  it("takes the added or the removed moment, and null when it is not known", () => {
    expect(anchor("add", BASE + 5000, [])).toBe(BASE + 5000);
    expect(anchor("remove", null)).toBe(BASE);
    expect(anchor("add", null, [])).toBeNull();
    expect(anchor("adjust", BASE, ["zzz"])).toBeNull();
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

describe("rowsBeforeCorrection", () => {
  const row = (
    id: string,
    supersedes: string | null = null,
    correction: string | null = null,
  ) => ({ id, supersedes_event_id: supersedes, correction_id: correction });
  // Out of order on purpose: a replacement of a replacement comes first.
  const rows = [
    row("third", "second", "r2"),
    row("second", "first", "r1"),
    row("first"),
    row("added", null, "r1"),
    row("other", null, "r3"),
  ];

  it("leaves out what the request wrote and whatever replaced that since", () => {
    const before = rowsBeforeCorrection(rows, {
      id: "r1",
      targetEventIds: ["first"],
    });
    expect(before.map((entry) => entry.id)).toEqual(["first", "other"]);
  });

  it("gives a rejected request its targets back when they were replaced later", () => {
    const before = rowsBeforeCorrection(rows, {
      id: "refused",
      targetEventIds: ["first"],
    });
    expect(before.map((entry) => entry.id)).toEqual(["first", "added", "other"]);
  });
});
