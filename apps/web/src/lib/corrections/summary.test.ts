import { describe, expect, it } from "vitest";

import { brusselsLocalToInstant, t } from "@cloxa/i18n";

import {
  INITIAL_CORRECTION_FORM_STATE,
  type CorrectionFormState,
  type CorrectionTargetOption,
} from "./form";
import { correctionChange, correctionFacts } from "./summary";

const clockOut: CorrectionTargetOption = {
  id: "out",
  type: "clock_out",
  occurredAtIso: brusselsLocalToInstant("2026-11-30", "23:55").toISOString(),
};

const state = (changes: Partial<CorrectionFormState>): CorrectionFormState => ({
  ...INITIAL_CORRECTION_FORM_STATE,
  date: "2026-11-30",
  ...changes,
});

const values = (changes: Partial<CorrectionFormState>, manager = false) =>
  Object.fromEntries(
    correctionFacts({
      state: state(changes),
      targets: [clockOut],
      dayLabel: "maandag 30 november",
      manager,
    }).map(({ labelKey, value }) => [t(labelKey), value]),
  );

describe("correctionFacts", () => {
  it("leaves every question open at the start", () => {
    expect(values({})).toEqual({
      Soort: null,
      Dag: "maandag 30 november",
      Moment: null,
      Reden: null,
    });
  });

  it("fills in what is chosen, before the time is known", () => {
    expect(values({ step: 2, kind: "add", eventType: "clock_in" })).toMatchObject({
      Soort: "Ik vergat in te klokken",
      Moment: "Begonnen met werken",
    });
  });

  it("names no moment before the day is chosen", () => {
    const facts = correctionFacts({
      state: state({ kind: "adjust", targetEventId: "out" }),
      targets: [clockOut],
      dayLabel: null,
      manager: false,
    });
    expect(facts.find(({ labelKey }) => t(labelKey) === "Moment")?.value).toBeNull();
  });

  it("names both ends of a pair, with the day of the end when it is another one", () => {
    expect(
      values({
        step: 2,
        kind: "add",
        eventType: "shift_pair",
        time: "22:00",
        endTime: "06:00",
        endNextDay: true,
      }),
    ).toMatchObject({
      Moment: "Hele dienst vergeten om 22:00",
      Tot: "06:00 (di 1 dec)",
    });
  });

  it("shows the day of a new time only when it moves to another day", () => {
    const adjust = { step: 2, kind: "adjust", targetEventId: "out" } as const;
    expect(values(adjust)["Juiste tijd"]).toBeNull();
    expect(values({ ...adjust, time: "23:30" })["Juiste tijd"]).toBe("23:30");
    expect(values({ ...adjust, time: "00:05", dayOffset: 1 })["Juiste tijd"]).toBe(
      "00:05 (di 1 dec)",
    );
  });

  it("says that a reason is left out only on the last step, and never to a manager", () => {
    const remove = { kind: "remove", targetEventId: "out" } as const;
    expect(values({ ...remove, step: 2 })["Reden"]).toBeNull();
    expect(values({ ...remove, step: 3 })["Reden"]).toBe("Geen reden opgegeven");
    expect(values({ ...remove, step: 3 }, true)["Reden"]).toBeNull();
    expect(values({ ...remove, step: 3, reason: " Bus gemist " })["Reden"]).toBe(
      "Bus gemist",
    );
  });
});

describe("a pause or a whole shift that goes", () => {
  const at = (id: string, type: CorrectionTargetOption["type"], time: string) => ({
    id,
    type,
    occurredAtIso: brusselsLocalToInstant("2026-11-30", time).toISOString(),
  });
  const targets = [
    at("in", "clock_in", "08:00"),
    at("bs", "break_start", "12:00"),
    at("be", "break_end", "12:30"),
    at("out", "clock_out", "17:00"),
  ];
  const input = (targetEventId: string) => ({
    state: state({ step: 3, kind: "remove", targetEventId }),
    targets,
    manager: false,
    dayLabel: "maandag 30 november",
  });

  it("names it with its first and last time", () => {
    expect(correctionChange(input("bs"))).toEqual({
      label: "Pauze",
      was: "12:00–12:30",
      willBe: "verwijderd",
    });
    expect(correctionChange(input("in"))).toEqual({
      label: "Hele dienst",
      was: "08:00–17:00",
      willBe: "verwijderd",
    });
    const moment = correctionFacts(input("in")).find(
      ({ labelKey }) => t(labelKey) === "Moment",
    );
    expect(moment?.value).toBe("Deze dienst helemaal: 08:00–17:00");
  });
});

describe("the site of an added registration", () => {
  const site = (siteName?: string | null) =>
    correctionFacts({
      state: state({ step: 2, kind: "add", eventType: "clock_in" }),
      targets: [],
      manager: false,
      dayLabel: "maandag 30 november",
      siteName,
    }).find(({ labelKey }) => t(labelKey) === "Locatie");

  it("is a fact only when there is a choice, open until it is made", () => {
    expect(site()).toBeUndefined();
    expect(site(null)).toMatchObject({ value: null });
    expect(site("Gent")).toMatchObject({ value: "Gent" });
  });
});

describe("correctionChange", () => {
  const change = (changes: Partial<CorrectionFormState>) =>
    correctionChange({ state: state(changes), targets: [clockOut], manager: false });

  it("has nothing to compare while the answer is incomplete", () => {
    expect(change({})).toBeNull();
    expect(change({ kind: "add", eventType: "clock_in" })).toBeNull();
    expect(change({ kind: "adjust", targetEventId: "out" })).toBeNull();
  });

  it("names the day of a stop that was only given days later", () => {
    const late = {
      ...clockOut,
      occurredAtIso: brusselsLocalToInstant("2026-12-03", "08:05").toISOString(),
    };
    expect(
      correctionChange({
        state: state({ kind: "adjust", targetEventId: "out", time: "17:00" }),
        targets: [late],
        manager: false,
      }),
    ).toMatchObject({ was: "08:05 (do 3 dec)", willBe: "17:00" });
  });

  it("compares the old and the new time, a removal and a missing moment", () => {
    expect(
      change({ kind: "adjust", targetEventId: "out", time: "23:30" }),
    ).toMatchObject({ label: "Gestopt met werken", was: "23:55", willBe: "23:30" });
    expect(change({ kind: "remove", targetEventId: "out" })).toMatchObject({
      was: "23:55",
      willBe: t("questions.willBeRemoved"),
    });
    expect(change({ kind: "add", eventType: "clock_in", time: "08:00" })).toMatchObject(
      {
        was: t("questions.wasNone"),
        willBe: "08:00",
      },
    );
  });
});
