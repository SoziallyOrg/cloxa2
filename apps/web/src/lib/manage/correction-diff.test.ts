import { describe, expect, it } from "vitest";

import type { ClockEvent } from "@cloxa/domain";

import { buildCorrectionDiff, type CorrectionRequestLike } from "./correction-diff";

function event(
  overrides: Partial<ClockEvent> & Pick<ClockEvent, "id" | "type" | "occurredAt">,
): ClockEvent {
  return {
    employeeId: "emp-1",
    siteId: "site-1",
    source: "app",
    ...overrides,
  };
}

const EFFECTIVE_LOG: ClockEvent[] = [
  event({
    id: "clock-in-1",
    type: "clock_in",
    occurredAt: Date.parse("2026-09-28T08:00:00+02:00"),
  }),
  event({
    id: "clock-out-1",
    type: "clock_out",
    occurredAt: Date.parse("2026-09-28T16:00:00+02:00"),
  }),
];

describe("buildCorrectionDiff", () => {
  it("adjust: shows before/after times and the resulting shift", () => {
    const request: CorrectionRequestLike = {
      kind: "adjust",
      targetEventIds: ["clock-in-1"],
      proposed: {
        events: [
          { target_event_id: "clock-in-1", occurred_at: "2026-09-28T07:30:00+02:00" },
        ],
      },
    };
    const diff = buildCorrectionDiff(request, EFFECTIVE_LOG);

    expect(diff.changes).toEqual([
      {
        type: "clock_in",
        beforeIso: new Date(Date.parse("2026-09-28T08:00:00+02:00")).toISOString(),
        afterIso: "2026-09-28T07:30:00+02:00",
      },
    ]);
    expect(diff.beforeShifts).toHaveLength(1);
    expect(diff.beforeShifts[0]!.start).toBe(Date.parse("2026-09-28T08:00:00+02:00"));
    expect(diff.afterShifts).toHaveLength(1);
    expect(diff.afterShifts[0]!.start).toBe(Date.parse("2026-09-28T07:30:00+02:00"));
  });

  it("add: a missed break shows only an after time", () => {
    const request: CorrectionRequestLike = {
      kind: "add",
      targetEventIds: [],
      proposed: {
        events: [
          {
            type: "break_start",
            occurred_at: "2026-09-28T12:00:00+02:00",
            site_id: "site-1",
          },
          {
            type: "break_end",
            occurred_at: "2026-09-28T12:30:00+02:00",
            site_id: "site-1",
          },
        ],
      },
    };
    const diff = buildCorrectionDiff(request, EFFECTIVE_LOG);

    expect(diff.changes).toEqual([
      { type: "break_start", beforeIso: null, afterIso: "2026-09-28T12:00:00+02:00" },
      { type: "break_end", beforeIso: null, afterIso: "2026-09-28T12:30:00+02:00" },
    ]);
    expect(diff.afterShifts[0]!.breaks).toHaveLength(1);
  });

  it("remove: shows only a before time and drops the event from the resulting shift", () => {
    const request: CorrectionRequestLike = {
      kind: "remove",
      targetEventIds: ["clock-out-1"],
      proposed: {},
    };
    const diff = buildCorrectionDiff(request, EFFECTIVE_LOG);

    expect(diff.changes).toEqual([
      {
        type: "clock_out",
        beforeIso: new Date(Date.parse("2026-09-28T16:00:00+02:00")).toISOString(),
        afterIso: null,
      },
    ]);
    expect(diff.afterShifts[0]!.open).toBe(true);
  });

  describe("affectedShifts", () => {
    const at = (iso: string) => Date.parse(iso);
    const TWO_SERVICES: ClockEvent[] = [
      event({
        id: "in-am",
        type: "clock_in",
        occurredAt: at("2026-09-28T08:00:00+02:00"),
      }),
      event({
        id: "out-am",
        type: "clock_out",
        occurredAt: at("2026-09-28T12:00:00+02:00"),
      }),
      event({
        id: "in-pm",
        type: "clock_in",
        occurredAt: at("2026-09-28T14:00:00+02:00"),
      }),
      event({
        id: "out-pm",
        type: "clock_out",
        occurredAt: at("2026-09-28T18:00:00+02:00"),
      }),
    ];

    it("two services on one day: the evening change shows the evening service, not the morning one", () => {
      const diff = buildCorrectionDiff(
        {
          kind: "adjust",
          targetEventIds: ["out-pm"],
          proposed: {
            events: [
              { target_event_id: "out-pm", occurred_at: "2026-09-28T18:30:00+02:00" },
            ],
          },
        },
        TWO_SERVICES,
      );
      expect(diff.affectedShifts).toHaveLength(1);
      expect(diff.affectedShifts[0]!.start).toBe(at("2026-09-28T14:00:00+02:00"));
      expect(diff.affectedShifts[0]!.end).toBe(at("2026-09-28T18:30:00+02:00"));
    });

    it("two services: a morning change shows the morning service", () => {
      const diff = buildCorrectionDiff(
        {
          kind: "adjust",
          targetEventIds: ["in-am"],
          proposed: {
            events: [
              { target_event_id: "in-am", occurred_at: "2026-09-28T07:30:00+02:00" },
            ],
          },
        },
        TWO_SERVICES,
      );
      expect(diff.affectedShifts.map((shift) => shift.start)).toEqual([
        at("2026-09-28T07:30:00+02:00"),
      ]);
    });

    it("add: a break added in the afternoon belongs to the afternoon service", () => {
      const diff = buildCorrectionDiff(
        {
          kind: "add",
          targetEventIds: [],
          proposed: {
            events: [
              {
                type: "break_start",
                occurred_at: "2026-09-28T16:00:00+02:00",
                site_id: "site-1",
              },
              {
                type: "break_end",
                occurred_at: "2026-09-28T16:15:00+02:00",
                site_id: "site-1",
              },
            ],
          },
        },
        TWO_SERVICES,
      );
      expect(diff.affectedShifts).toHaveLength(1);
      expect(diff.affectedShifts[0]!.start).toBe(at("2026-09-28T14:00:00+02:00"));
    });

    it("a request that touches both services lists both", () => {
      const diff = buildCorrectionDiff(
        {
          kind: "adjust",
          targetEventIds: ["out-am", "out-pm"],
          proposed: {
            events: [
              { target_event_id: "out-am", occurred_at: "2026-09-28T12:15:00+02:00" },
              { target_event_id: "out-pm", occurred_at: "2026-09-28T18:15:00+02:00" },
            ],
          },
        },
        TWO_SERVICES,
      );
      expect(diff.affectedShifts).toHaveLength(2);
    });

    it("overnight shift: moving the clock-out keeps the shift across midnight", () => {
      const night: ClockEvent[] = [
        event({
          id: "in-n",
          type: "clock_in",
          occurredAt: at("2026-09-28T22:00:00+02:00"),
        }),
        event({
          id: "out-n",
          type: "clock_out",
          occurredAt: at("2026-09-29T06:00:00+02:00"),
        }),
      ];
      const diff = buildCorrectionDiff(
        {
          kind: "adjust",
          targetEventIds: ["out-n"],
          proposed: {
            events: [
              { target_event_id: "out-n", occurred_at: "2026-09-29T06:30:00+02:00" },
            ],
          },
        },
        night,
      );
      expect(diff.affectedShifts).toHaveLength(1);
      expect(diff.affectedShifts[0]!.overnight).toBe(true);
      expect(diff.affectedShifts[0]!.start).toBe(at("2026-09-28T22:00:00+02:00"));
      expect(diff.affectedShifts[0]!.end).toBe(at("2026-09-29T06:30:00+02:00"));
    });

    it("no range when the changed event ends up in no shift", () => {
      // The clock-in is outside the loaded window: the lone clock-out has no shift.
      const diff = buildCorrectionDiff(
        {
          kind: "adjust",
          targetEventIds: ["out-n"],
          proposed: {
            events: [
              { target_event_id: "out-n", occurred_at: "2026-09-29T06:30:00+02:00" },
            ],
          },
        },
        [
          event({
            id: "out-n",
            type: "clock_out",
            occurredAt: at("2026-09-29T06:00:00+02:00"),
          }),
        ],
      );
      expect(diff.affectedShifts).toEqual([]);
    });

    it("no range when a changed event sits on the border of two shifts", () => {
      const log: ClockEvent[] = [
        event({
          id: "a-in",
          type: "clock_in",
          occurredAt: at("2026-09-28T08:00:00+02:00"),
        }),
        event({
          id: "a-out",
          type: "clock_out",
          occurredAt: at("2026-09-28T12:00:00+02:00"),
        }),
        event({
          id: "b-in",
          type: "clock_in",
          occurredAt: at("2026-09-28T14:00:00+02:00"),
        }),
        event({
          id: "b-out",
          type: "clock_out",
          occurredAt: at("2026-09-28T18:00:00+02:00"),
        }),
      ];
      const diff = buildCorrectionDiff(
        {
          kind: "adjust",
          targetEventIds: ["a-out"],
          proposed: {
            events: [
              { target_event_id: "a-out", occurred_at: "2026-09-28T14:00:00+02:00" },
            ],
          },
        },
        log,
      );
      expect(diff.afterShifts).toHaveLength(2);
      expect(diff.affectedShifts).toEqual([]);
    });

    it("remove: a removed break shows the service that held it; a removed whole service shows none", () => {
      const withBreak: ClockEvent[] = [
        ...TWO_SERVICES,
        event({
          id: "bs",
          type: "break_start",
          occurredAt: at("2026-09-28T16:00:00+02:00"),
        }),
        event({
          id: "be",
          type: "break_end",
          occurredAt: at("2026-09-28T16:15:00+02:00"),
        }),
      ];
      const brk = buildCorrectionDiff(
        { kind: "remove", targetEventIds: ["bs", "be"], proposed: {} },
        withBreak,
      );
      expect(brk.affectedShifts.map((shift) => shift.start)).toEqual([
        at("2026-09-28T14:00:00+02:00"),
      ]);

      const whole = buildCorrectionDiff(
        { kind: "remove", targetEventIds: ["in-am", "out-am"], proposed: {} },
        TWO_SERVICES,
      );
      expect(whole.affectedShifts).toEqual([]);
    });
  });
});
