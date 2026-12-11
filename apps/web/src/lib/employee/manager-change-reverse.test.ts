import { describe, expect, it } from "vitest";

import { reverseOfManagerChange, type ReverseInput } from "./manager-change-reverse";

// Late September 2026 is CEST (UTC+2): 06:00Z is 08:00 in Brussels.
const DAY = "2026-09-29";
const days = (...ids: string[]): ReverseInput["days"] => [
  { key: DAY, targets: ids.map((id) => ({ id })) },
  { key: "2026-09-28", targets: [] },
];

describe("reverseOfManagerChange", () => {
  it("adjust: adjusts the manager's event back to the old time", () => {
    const result = reverseOfManagerChange({
      kind: "adjust",
      oldEvents: [{ id: "old", type: "clock_out", occurredAt: "2026-09-29T14:30:00Z" }],
      newEvents: [
        {
          id: "new",
          type: "clock_out",
          occurredAt: "2026-09-29T15:30:00Z",
          supersedesEventId: "old",
        },
      ],
      days: days("new"),
    });
    expect(result).toEqual({
      step: 3,
      kind: "adjust",
      eventType: null,
      date: DAY,
      time: "16:30",
      dayOffset: 0,
      endTime: "",
      endNextDay: false,
      targetEventId: "new",
    });
  });

  it("adjust: a time on the other side of midnight becomes a day offset", () => {
    const result = reverseOfManagerChange({
      kind: "adjust",
      oldEvents: [{ id: "old", type: "clock_out", occurredAt: "2026-09-29T22:30:00Z" }],
      newEvents: [
        {
          id: "new",
          type: "clock_out",
          occurredAt: "2026-09-29T21:30:00Z",
          supersedesEventId: "old",
        },
      ],
      days: days("new"),
    });
    // 00:30 on the 30th (Brussels) vs the new event at 23:30 on the 29th.
    expect(result).toMatchObject({ time: "00:30", dayOffset: 1, targetEventId: "new" });
  });

  it("add: removes the one event the manager added", () => {
    const result = reverseOfManagerChange({
      kind: "add",
      oldEvents: [],
      newEvents: [
        {
          id: "added",
          type: "clock_in",
          occurredAt: "2026-09-29T06:00:00Z",
          supersedesEventId: null,
        },
      ],
      days: days("added"),
    });
    expect(result).toMatchObject({
      step: 3,
      kind: "remove",
      date: DAY,
      targetEventId: "added",
    });
  });

  it("remove: adds the old time back (one event)", () => {
    const result = reverseOfManagerChange({
      kind: "remove",
      oldEvents: [{ id: "old", type: "clock_in", occurredAt: "2026-09-29T06:00:00Z" }],
      newEvents: [],
      days: days(),
    });
    expect(result).toMatchObject({
      step: 3,
      kind: "add",
      eventType: "clock_in",
      date: DAY,
      time: "08:00",
      targetEventId: null,
    });
  });

  it("remove: adds a removed shift or break back as a pair", () => {
    const shift = reverseOfManagerChange({
      kind: "remove",
      oldEvents: [
        { id: "a", type: "clock_in", occurredAt: "2026-09-29T06:00:00Z" },
        { id: "b", type: "clock_out", occurredAt: "2026-09-29T14:00:00Z" },
      ],
      newEvents: [],
      days: days(),
    });
    expect(shift).toMatchObject({
      kind: "add",
      eventType: "shift_pair",
      time: "08:00",
      endTime: "16:00",
      endNextDay: false,
    });

    const night = reverseOfManagerChange({
      kind: "remove",
      oldEvents: [
        { id: "a", type: "clock_in", occurredAt: "2026-09-29T20:00:00Z" },
        { id: "b", type: "clock_out", occurredAt: "2026-09-30T04:00:00Z" },
      ],
      newEvents: [],
      days: days(),
    });
    expect(night).toMatchObject({ eventType: "shift_pair", endNextDay: true });

    const pause = reverseOfManagerChange({
      kind: "remove",
      oldEvents: [
        { id: "a", type: "break_start", occurredAt: "2026-09-29T10:00:00Z" },
        { id: "b", type: "break_end", occurredAt: "2026-09-29T10:30:00Z" },
      ],
      newEvents: [],
      days: days(),
    });
    expect(pause).toMatchObject({
      eventType: "break_pair",
      time: "12:00",
      endTime: "12:30",
    });
  });

  it("gives up (null) when it cannot be one simple request", () => {
    const written = (id: string, supersedes: string | null) => ({
      id,
      type: "clock_in",
      occurredAt: "2026-09-29T06:00:00Z",
      supersedesEventId: supersedes,
    });
    // Two events added: the form removes one at a time.
    expect(
      reverseOfManagerChange({
        kind: "add",
        oldEvents: [],
        newEvents: [written("a", null), written("b", null)],
        days: days("a", "b"),
      }),
    ).toBeNull();
    // The manager's event is not selectable any more (changed again, or out of the window).
    expect(
      reverseOfManagerChange({
        kind: "add",
        oldEvents: [],
        newEvents: [written("a", null)],
        days: days(),
      }),
    ).toBeNull();
    // Mismatched pair, and an unknown kind.
    expect(
      reverseOfManagerChange({
        kind: "remove",
        oldEvents: [
          { id: "a", type: "clock_out", occurredAt: "2026-09-29T06:00:00Z" },
          { id: "b", type: "clock_in", occurredAt: "2026-09-29T14:00:00Z" },
        ],
        newEvents: [],
        days: days(),
      }),
    ).toBeNull();
    expect(
      reverseOfManagerChange({
        kind: "other",
        oldEvents: [],
        newEvents: [],
        days: days(),
      }),
    ).toBeNull();
  });
});
