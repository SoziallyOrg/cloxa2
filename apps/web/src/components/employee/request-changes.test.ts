import { describe, expect, it } from "vitest";

import { requestChanges } from "./request-changes";

// Brussels is UTC+2 in September 2026.
const clockOut = { id: "e1", type: "clock_out", occurredAt: "2026-09-29T14:30:00Z" };

describe("requestChanges", () => {
  it("shows an added registration as 'geen' to the new time", () => {
    const result = requestChanges({
      kind: "add",
      proposed: {
        events: [
          { type: "clock_in", occurred_at: "2026-09-29T06:00:00Z", site_id: "s" },
        ],
      },
      targetEventIds: [],
      targetEvents: [],
    });
    expect(result.changes).toEqual([
      { typeLabel: "Begonnen met werken", was: "geen", willBe: "08:00" },
    ]);
    expect(result.dayLabel).toBe("di 29 sep");
  });

  it("shows an adjusted registration from the old to the new time", () => {
    const result = requestChanges({
      kind: "adjust",
      proposed: {
        events: [{ target_event_id: "e1", occurred_at: "2026-09-29T14:45:00Z" }],
      },
      targetEventIds: ["e1"],
      targetEvents: [clockOut],
    });
    expect(result.changes).toEqual([
      { typeLabel: "Gestopt met werken", was: "16:30", willBe: "16:45" },
    ]);
  });

  it("shows a removed registration as 'verwijderd'", () => {
    const result = requestChanges({
      kind: "remove",
      proposed: {},
      targetEventIds: ["e1"],
      targetEvents: [clockOut],
    });
    expect(result.changes).toEqual([
      { typeLabel: "Gestopt met werken", was: "16:30", willBe: "verwijderd" },
    ]);
  });

  // 08:00 to 17:00 with a pause.
  const shift = [
    { id: "out", type: "clock_out", occurredAt: "2026-09-29T15:00:00Z" },
    { id: "in", type: "clock_in", occurredAt: "2026-09-29T06:00:00Z" },
    { id: "bs", type: "break_start", occurredAt: "2026-09-29T10:00:00Z" },
    { id: "be", type: "break_end", occurredAt: "2026-09-29T10:30:00Z" },
  ];
  const removed = (...ids: string[]) =>
    requestChanges({
      kind: "remove",
      proposed: {},
      targetEventIds: ids,
      targetEvents: shift,
    });

  it("shows a removed pause or shift as one thing", () => {
    expect(removed("bs", "be").changes).toEqual([
      { typeLabel: "Pauze", was: "12:00–12:30", willBe: "verwijderd" },
    ]);
    expect(removed("in", "bs", "be", "out")).toMatchObject({
      changes: [{ typeLabel: "Hele dienst", was: "08:00–17:00", willBe: "verwijderd" }],
      dayLabel: "di 29 sep",
    });
  });

  it("names no range when one of the removed times is not known", () => {
    expect(removed("in", "gone", "out").changes).toHaveLength(2);
  });

  it("names the day of an old time on another day than the new one", () => {
    const result = requestChanges({
      kind: "adjust",
      proposed: {
        events: [{ target_event_id: "e1", occurred_at: "2026-09-25T15:00:00Z" }],
      },
      targetEventIds: ["e1"],
      targetEvents: [clockOut],
    });
    expect(result.changes[0]).toMatchObject({
      was: "16:30 (di 29 sep)",
      willBe: "17:00",
    });
    expect(result.dayLabel).toBe("vr 25 sep");
  });

  it("skips what it cannot resolve instead of guessing", () => {
    expect(
      requestChanges({
        kind: "remove",
        proposed: null,
        targetEventIds: ["x"],
        targetEvents: [],
      }).changes,
    ).toEqual([]);
  });
});
