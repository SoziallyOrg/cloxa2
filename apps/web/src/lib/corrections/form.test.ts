import { describe, expect, it } from "vitest";

import { t } from "@cloxa/i18n";

import {
  addSummaryKey,
  buildCorrectionPayload,
  describeInstant,
  describeMoment,
  canAdvance,
  dayChoiceLabel,
  dayOffsetOf,
  endLimit,
  lateBreakEnd,
  lateBreakOf,
  INITIAL_CORRECTION_FORM_STATE,
  siteOf,
  withOnlyTarget,
  type CorrectionFormState,
  type CorrectionTargetOption,
} from "./form";

const SITE_ID = "11111111-1111-1111-1111-111111111111";
const EVENT_ID = "22222222-2222-2222-2222-222222222222";
const TARGETS: readonly CorrectionTargetOption[] = [
  { id: EVENT_ID, type: "clock_in", occurredAtIso: "2026-09-27T06:00:00.000Z" },
];

describe("step navigation", () => {
  it("won't advance from step 1 without a chosen kind", () => {
    expect(canAdvance(INITIAL_CORRECTION_FORM_STATE, [])).toBe(false);
    expect(canAdvance({ ...INITIAL_CORRECTION_FORM_STATE, kind: "add" }, [])).toBe(
      true,
    );
  });

  it("requires an event type, date and time for 'add' at step 2", () => {
    const base: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      step: 2,
      kind: "add",
    };
    expect(canAdvance(base, [])).toBe(false);
    expect(
      canAdvance(
        { ...base, eventType: "clock_in", date: "2026-09-27", time: "08:00" },
        [],
      ),
    ).toBe(true);
  });

  it("requires a target and a new time for 'adjust' at step 2", () => {
    const base: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      step: 2,
      kind: "adjust",
    };
    expect(canAdvance(base, TARGETS)).toBe(false);
    expect(
      canAdvance(
        { ...base, targetEventId: EVENT_ID, date: "2026-09-27", time: "08:05" },
        TARGETS,
      ),
    ).toBe(true);
  });

  it("requires a target for 'remove' at step 2, and refuses when there are none", () => {
    const base: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      step: 2,
      kind: "remove",
      targetEventId: EVENT_ID,
    };
    expect(canAdvance(base, [])).toBe(false);
    expect(canAdvance(base, TARGETS)).toBe(true);
  });

  it("always allows advancing from step 3 (reason is optional)", () => {
    const state: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      step: 3,
      kind: "remove",
      targetEventId: EVENT_ID,
    };
    expect(canAdvance(state, TARGETS)).toBe(true);
  });
});

describe("withOnlyTarget", () => {
  const remove: CorrectionFormState = {
    ...INITIAL_CORRECTION_FORM_STATE,
    kind: "remove",
  };

  it("chooses the only registration of the day", () => {
    expect(withOnlyTarget(remove, TARGETS).targetEventId).toBe(EVENT_ID);
    expect(withOnlyTarget({ ...remove, kind: "adjust" }, TARGETS).targetEventId).toBe(
      EVENT_ID,
    );
  });

  it("leaves the choice open when adding, or with more than one or none", () => {
    const add: CorrectionFormState = { ...remove, kind: "add" };
    expect(withOnlyTarget(add, TARGETS)).toBe(add);
    expect(withOnlyTarget(remove, [])).toBe(remove);
    const two = [...TARGETS, { ...TARGETS[0]!, id: SITE_ID }];
    expect(withOnlyTarget(remove, two)).toBe(remove);
  });
});

describe("buildCorrectionPayload", () => {
  it("builds an 'add' payload with a Brussels-local time converted to an instant", () => {
    const state: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      kind: "add",
      eventType: "clock_in",
      date: "2026-09-27",
      time: "08:00",
      reason: "Vergeten in te klokken",
    };
    expect(buildCorrectionPayload(state, SITE_ID)).toEqual({
      kind: "add",
      events: [
        { type: "clock_in", occurredAt: "2026-09-27T06:00:00.000Z", siteId: SITE_ID },
      ],
      reason: "Vergeten in te klokken",
    });
  });

  it("handles the DST spring-forward gap in an 'add' payload", () => {
    const state: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      kind: "add",
      eventType: "clock_in",
      date: "2026-03-29",
      time: "02:30",
      reason: "",
    };
    const payload = buildCorrectionPayload(state, SITE_ID);
    expect(payload?.kind).toBe("add");
    if (payload?.kind === "add") {
      expect(payload.events[0]?.occurredAt).toBe("2026-03-29T01:30:00.000Z");
    }
    expect(payload?.reason).toBe("Geen reden opgegeven.");
  });

  it("builds an 'adjust' payload", () => {
    const state: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      kind: "adjust",
      targetEventId: EVENT_ID,
      date: "2026-09-27",
      time: "08:05",
      reason: "Typfout",
    };
    expect(buildCorrectionPayload(state, SITE_ID)).toEqual({
      kind: "adjust",
      events: [{ targetEventId: EVENT_ID, occurredAt: "2026-09-27T06:05:00.000Z" }],
      reason: "Typfout",
    });
  });

  it("adjusts a night shift's clock-out on its own day, not the shift's day", () => {
    const state: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      kind: "adjust",
      targetEventId: EVENT_ID,
      date: "2026-09-25",
      time: "05:30",
      reason: "Typfout",
    };
    // 05:12 on Saturday 26 Sep (CEST) is 03:12Z.
    const targets = [
      {
        id: EVENT_ID,
        type: "clock_out" as const,
        occurredAtIso: "2026-09-26T03:12:00.000Z",
        dayLabel: "za 26 sep",
      },
    ];
    expect(buildCorrectionPayload(state, SITE_ID, {}, targets)).toEqual({
      kind: "adjust",
      events: [{ targetEventId: EVENT_ID, occurredAt: "2026-09-26T03:30:00.000Z" }],
      reason: "Typfout",
    });
  });

  it("describes a moment with its day only when it is another day", () => {
    expect(describeMoment("Gestopt met werken", "05:12", "za 3 okt")).toBe(
      "Gestopt met werken om 05:12 (za 3 okt)",
    );
    expect(describeMoment("Gestopt met werken", "17:05")).toBe(
      "Gestopt met werken om 17:05",
    );
  });

  it("builds a 'remove' payload without a time", () => {
    const state: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      kind: "remove",
      targetEventId: EVENT_ID,
      reason: "Dubbele registratie",
    };
    expect(buildCorrectionPayload(state, SITE_ID, {}, TARGETS)).toEqual({
      kind: "remove",
      targetEventIds: [EVENT_ID],
      reason: "Dubbele registratie",
    });
  });

  it("returns null when the form isn't complete", () => {
    expect(buildCorrectionPayload(INITIAL_CORRECTION_FORM_STATE, SITE_ID)).toBeNull();
    expect(
      buildCorrectionPayload(
        { ...INITIAL_CORRECTION_FORM_STATE, kind: "add", eventType: "clock_in" },
        SITE_ID,
      ),
    ).toBeNull();
  });
});

describe("pairs and day offsets", () => {
  const add: CorrectionFormState = {
    ...INITIAL_CORRECTION_FORM_STATE,
    step: 2,
    kind: "add",
    date: "2026-09-27",
  };

  it("sends a forgotten break as one request with both events", () => {
    const state = {
      ...add,
      eventType: "break_pair" as const,
      time: "12:00",
      endTime: "12:30",
    };
    expect(canAdvance(state, [])).toBe(true);
    const payload = buildCorrectionPayload(state, SITE_ID);
    expect(payload).toEqual({
      kind: "add",
      events: [
        {
          type: "break_start",
          occurredAt: "2026-09-27T10:00:00.000Z",
          siteId: SITE_ID,
        },
        { type: "break_end", occurredAt: "2026-09-27T10:30:00.000Z", siteId: SITE_ID },
      ],
      reason: "Geen reden opgegeven.",
    });
  });

  it("sends a whole forgotten shift that ends the next day", () => {
    const state = {
      ...add,
      eventType: "shift_pair" as const,
      time: "22:00",
      endTime: "06:00",
      endNextDay: true,
    };
    const payload = buildCorrectionPayload(state, SITE_ID);
    expect(
      payload?.kind === "add" && payload.events.map((e) => [e.type, e.occurredAt]),
    ).toEqual([
      ["clock_in", "2026-09-27T20:00:00.000Z"],
      ["clock_out", "2026-09-28T04:00:00.000Z"],
    ]);
  });

  it("refuses a pair whose end is not after its start", () => {
    const state = {
      ...add,
      eventType: "shift_pair" as const,
      time: "22:00",
      endTime: "06:00",
    };
    expect(canAdvance(state, [])).toBe(false);
    expect(buildCorrectionPayload(state, SITE_ID)).toBeNull();
    expect(canAdvance({ ...state, endNextDay: true }, [])).toBe(true);
  });

  it("converts a next-day end DST-safely (clocks go back on 25 Oct 2026)", () => {
    const state = {
      ...add,
      date: "2026-10-24",
      eventType: "shift_pair" as const,
      time: "22:00",
      endTime: "06:00",
      endNextDay: true,
    };
    const payload = buildCorrectionPayload(state, SITE_ID);
    // 22:00 CEST = 20:00Z; 06:00 CET on the 25th = 05:00Z (9 hours later, not 8).
    expect(payload?.kind === "add" && payload.events.map((e) => e.occurredAt)).toEqual([
      "2026-10-24T20:00:00.000Z",
      "2026-10-25T05:00:00.000Z",
    ]);
  });

  it("puts a single added moment on the next day when asked", () => {
    const state = {
      ...add,
      eventType: "clock_out" as const,
      time: "00:10",
      dayOffset: 1 as const,
    };
    const payload = buildCorrectionPayload(state, SITE_ID);
    expect(payload?.kind === "add" && payload.events[0]?.occurredAt).toBe(
      "2026-09-27T22:10:00.000Z",
    );
  });

  it("adjusts 23:55 to 00:05 on the next day and back a day", () => {
    const target = {
      id: EVENT_ID,
      type: "clock_out" as const,
      occurredAtIso: "2026-09-27T21:55:00.000Z", // 23:55 CEST on the 27th
    };
    const base: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      kind: "adjust",
      targetEventId: EVENT_ID,
      date: "2026-09-27",
      time: "00:05",
      reason: "x",
    };
    const at = (state: CorrectionFormState) => {
      const payload = buildCorrectionPayload(state, SITE_ID, {}, [target]);
      return payload?.kind === "adjust" ? payload.events[0]?.occurredAt : undefined;
    };
    expect(at({ ...base, dayOffset: 1 })).toBe("2026-09-27T22:05:00.000Z");
    expect(at({ ...base, dayOffset: 0 })).toBe("2026-09-26T22:05:00.000Z");
    expect(at({ ...base, dayOffset: -1 })).toBe("2026-09-25T22:05:00.000Z");
  });
});

const target = (
  id: string,
  type: CorrectionTargetOption["type"],
  occurredAtIso: string,
): CorrectionTargetOption => ({ id, type, occurredAtIso });

describe("removing a pause or a whole shift", () => {
  // Brussels is UTC+1 in December.
  const shift = [
    target("in", "clock_in", "2026-12-25T07:00:00.000Z"),
    target("bs", "break_start", "2026-12-25T11:00:00.000Z"),
    target("be", "break_end", "2026-12-25T11:30:00.000Z"),
    target("out", "clock_out", "2026-12-25T16:00:00.000Z"),
  ];
  const remove = (targetEventId: string): CorrectionFormState => ({
    ...INITIAL_CORRECTION_FORM_STATE,
    step: 2,
    kind: "remove",
    date: "2026-12-25",
    targetEventId,
  });
  const removed = (targetEventId: string) => {
    const payload = buildCorrectionPayload(remove(targetEventId), null, {}, shift);
    return payload?.kind === "remove" ? payload.targetEventIds : null;
  };

  it("sends every registration of what was chosen in one request", () => {
    expect(removed("bs")).toEqual(["bs", "be"]);
    expect(removed("in")).toEqual(["in", "bs", "be", "out"]);
  });

  it("refuses half a pause or half a shift, which the database would refuse too", () => {
    expect(canAdvance(remove("be"), shift)).toBe(false);
    expect(removed("be")).toBeNull();
    expect(canAdvance(remove("out"), shift)).toBe(false);
    expect(canAdvance(remove("bs"), shift)).toBe(true);
  });
});

describe("the day of a changed time", () => {
  const adjust = (
    targetEventId: string,
    fields: Partial<CorrectionFormState> = {},
  ): CorrectionFormState => ({
    ...INITIAL_CORRECTION_FORM_STATE,
    step: 2,
    kind: "adjust",
    date: "2026-12-25",
    targetEventId,
    ...fields,
  });
  // Friday 25 December 08:00, the stop only given on Monday 28 December 08:05.
  const late = [
    target("in", "clock_in", "2026-12-25T07:00:00.000Z"),
    target("out", "clock_out", "2026-12-28T07:05:00.000Z"),
  ];
  // Friday 22:00 to Saturday 05:12, with a pause after midnight.
  const night = [
    target("in", "clock_in", "2026-12-25T21:00:00.000Z"),
    target("bs", "break_start", "2026-12-25T23:30:00.000Z"),
    target("be", "break_end", "2026-12-25T23:50:00.000Z"),
    target("out", "clock_out", "2026-12-26T04:12:00.000Z"),
  ];
  const sent = (
    state: CorrectionFormState,
    targets: readonly CorrectionTargetOption[],
  ) => {
    const payload = buildCorrectionPayload(state, null, {}, targets);
    return payload?.kind === "adjust" ? payload.events[0]?.occurredAt : null;
  };

  it("starts from the shift's day for a stop given days later", () => {
    expect(sent(adjust("out", { time: "17:00" }), late)).toBe(
      "2026-12-25T16:00:00.000Z",
    );
    expect(sent(adjust("out", { time: "01:15", dayOffset: 1 }), late)).toBe(
      "2026-12-26T00:15:00.000Z",
    );
  });

  it("does so as well when the stop was given the next morning", () => {
    const morning = [late[0]!, target("out", "clock_out", "2026-12-26T07:00:00.000Z")];
    expect(dayOffsetOf(adjust("out"), morning)).toBe(0);
  });

  it("leaves the times of a night shift on the day after", () => {
    expect(sent(adjust("out", { time: "05:30" }), night)).toBe(
      "2026-12-26T04:30:00.000Z",
    );
    expect(sent(adjust("bs", { time: "00:20" }), night)).toBe(
      "2026-12-25T23:20:00.000Z",
    );
    // The pause began before midnight after all.
    expect(sent(adjust("bs", { time: "23:50", dayOffset: 0 }), night)).toBe(
      "2026-12-25T22:50:00.000Z",
    );
    expect(sent(adjust("in", { time: "21:45" }), night)).toBe(
      "2026-12-25T20:45:00.000Z",
    );
  });

  it("names the days", () => {
    expect(dayChoiceLabel("2026-12-25", 0)).toBe("vrijdag 25 december");
    expect(dayChoiceLabel("2026-12-25", 1)).toBe(
      "zaterdag 26 december (na middernacht)",
    );
    expect(dayChoiceLabel("2026-12-25", -1)).toBe("donderdag 24 december");
  });

  it("says after which day and time the end must come", () => {
    const limit = endLimit(adjust("out", { time: "07:00" }), late);
    expect(limit).toEqual({ day: "vrijdag", time: "08:00", tooEarly: true });
    expect(
      t("correctionForm.mustBeAfter", { day: limit!.day, time: limit!.time }),
    ).toContain("Je eindtijd moet na vrijdag 08:00 liggen");
    expect(endLimit(adjust("out", { time: "17:00" }), late)?.tooEarly).toBe(false);
    expect(endLimit(adjust("out"), late)?.tooEarly).toBe(false);
    expect(endLimit(adjust("out", { time: "00:45" }), night)).toEqual({
      day: "zaterdag",
      time: "00:50",
      tooEarly: true,
    });
    expect(endLimit(adjust("in", { time: "07:00" }), late)).toBeNull();
  });
});

describe("a stop that was given after a forgotten break", () => {
  const at = (
    id: string,
    type: CorrectionTargetOption["type"],
    occurredAtIso: string,
  ) => ({ id, type, occurredAtIso }) as const;
  // Started Friday 08:00, break at 12:00, both ends only given on Monday morning.
  const forgotten = [
    at("in", "clock_in", "2026-12-25T07:00:00.000Z"),
    at("bs", "break_start", "2026-12-25T11:00:00.000Z"),
    at("be", "break_end", "2026-12-28T07:05:00.000Z"),
    at("out", "clock_out", "2026-12-28T07:06:00.000Z"),
  ];
  const stop = (extra: Partial<CorrectionFormState>): CorrectionFormState => ({
    ...INITIAL_CORRECTION_FORM_STATE,
    step: 2,
    kind: "adjust",
    date: "2026-12-25",
    targetEventId: "out",
    time: "17:00",
    ...extra,
  });

  it("asks when the break ended and sends both times together", () => {
    expect(lateBreakOf(stop({}), forgotten)?.end.id).toBe("be");
    expect(endLimit(stop({}), forgotten)?.tooEarly).toBe(false);
    expect(canAdvance(stop({}), forgotten)).toBe(false);
    expect(buildCorrectionPayload(stop({}), null, {}, forgotten)).toBeNull();

    const answered = stop({ breakEndTime: "12:30" });
    expect(canAdvance(answered, forgotten)).toBe(true);
    expect(buildCorrectionPayload(answered, null, {}, forgotten)).toMatchObject({
      kind: "adjust",
      events: [
        { targetEventId: "be", occurredAt: "2026-12-25T11:30:00.000Z" },
        { targetEventId: "out", occurredAt: "2026-12-25T16:00:00.000Z" },
      ],
    });
  });

  it("wants the break to end after it began and before the stop", () => {
    for (const breakEndTime of ["11:59", "12:00", "17:00", "18:00"]) {
      expect(lateBreakEnd(stop({ breakEndTime }), forgotten)).toBeNull();
    }
  });

  it("follows a break past midnight", () => {
    const night = [
      at("in", "clock_in", "2026-12-25T21:00:00.000Z"),
      at("bs", "break_start", "2026-12-25T22:50:00.000Z"),
      at("be", "break_end", "2026-12-28T07:05:00.000Z"),
      at("out", "clock_out", "2026-12-28T07:06:00.000Z"),
    ];
    const answers = stop({ time: "05:00", dayOffset: 1, breakEndTime: "00:20" });
    expect(lateBreakEnd(answers, night)?.toISOString()).toBe(
      "2026-12-25T23:20:00.000Z",
    );
  });

  it("does not ask when the stop is before the break, or after its end", () => {
    expect(lateBreakOf(stop({ time: "11:00" }), forgotten)).toBeNull();
    expect(endLimit(stop({ time: "11:00" }), forgotten)?.tooEarly).toBe(true);
    const normal = [
      forgotten[0]!,
      forgotten[1]!,
      at("be", "break_end", "2026-12-25T11:30:00.000Z"),
      forgotten[3]!,
    ];
    expect(lateBreakOf(stop({}), normal)).toBeNull();
    expect(canAdvance(stop({}), normal)).toBe(true);
  });
});

describe("siteOf", () => {
  const sites = [{ id: "a" }, { id: "b" }];

  it("takes the choice, else where the day was clocked, else the only site", () => {
    expect(siteOf("a", "b", sites)).toBe("a");
    expect(siteOf(null, "b", sites)).toBe("b");
    expect(siteOf(null, null, [{ id: "a" }])).toBe("a");
  });

  it("is not known otherwise, and nothing is sent then", () => {
    expect(siteOf(null, null, sites)).toBeNull();
    // Not a site of this person any more.
    expect(siteOf(null, "gone", sites)).toBeNull();
    const add: CorrectionFormState = {
      ...INITIAL_CORRECTION_FORM_STATE,
      kind: "add",
      eventType: "clock_in",
      date: "2026-12-25",
      time: "08:00",
    };
    expect(buildCorrectionPayload(add, null)).toBeNull();
    expect(buildCorrectionPayload(add, "a")).not.toBeNull();
  });
});

describe("summary wording", () => {
  it("shows the Brussels date only for a moment on another day", () => {
    const sameDay = new Date("2026-12-01T21:00:00Z"); // 22:00 on 1 Dec
    const nextDay = new Date("2026-12-01T23:30:00Z"); // 00:30 on 2 Dec
    expect(describeInstant(sameDay, "2026-12-01")).toBe("22:00");
    expect(describeInstant(nextDay, "2026-12-01")).toBe("00:30 (wo 2 dec)");
  });

  it("is first person for an employee and neutral for a manager", () => {
    expect(t(addSummaryKey("clock_out", false))).toBe("Ik vergat uit te klokken");
    expect(t(addSummaryKey("clock_out", true))).toBe("Het uitklokken ontbreekt");
    for (const choice of ["clock_in", "break_pair", "shift_pair"] as const) {
      expect(t(addSummaryKey(choice, true))).not.toMatch(/Ik/);
    }
  });
});
