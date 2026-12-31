import { describe, expect, it } from "vitest";

import {
  brusselsTime,
  dayEvents,
  dayKey,
  DEMO_EMPLOYEE,
  DEMO_ORG,
  DEMO_TEAM,
  demoRefusal,
  missingEvents,
  parseDemoArgs,
  PREVIEW_MARK,
  type DemoEvent,
  type DemoEventType,
} from "./demo-lib.ts";

const amina = DEMO_TEAM.find(({ name }) => name === "Amina Peeters")!;
const forgetful = DEMO_TEAM.find(({ forgets }) => forgets)!;
/** A Wednesday, 14:00 in Brussels. */
const now = brusselsTime("2026-12-23", 14 * 60);

const AFTER: Record<string, DemoEventType[]> = {
  nothing: ["clock_in"],
  clock_in: ["break_start", "clock_out"],
  break_start: ["break_end"],
  break_end: ["break_start", "clock_out"],
  clock_out: ["clock_in"],
};
function expectSequence(events: readonly DemoEvent[], last: DemoEvent | null = null) {
  let state: string = last?.type ?? "nothing";
  let at = last?.at.getTime() ?? 0;
  for (const event of events) {
    expect(AFTER[state]).toContain(event.type);
    expect(event.at.getTime()).toBeGreaterThan(at);
    state = event.type;
    at = event.at.getTime();
  }
}

describe("missingEvents", () => {
  it("makes a possible past for everybody, never in the future", () => {
    for (const person of [DEMO_EMPLOYEE, ...DEMO_TEAM]) {
      const events = missingEvents(person, null, now);
      expect(events.length).toBeGreaterThan(30);
      expectSequence(events);
      expect(events.at(-1)!.at.getTime()).toBeLessThanOrEqual(now.getTime());
    }
  });

  it("adds nothing the second time and the rest of the day later on", () => {
    const first = missingEvents(amina, null, now);
    const last = first.at(-1)!;
    expect(missingEvents(amina, last, now)).toEqual([]);
    const evening = missingEvents(amina, last, brusselsTime("2026-12-23", 20 * 60));
    expect(evening.map(({ type }) => type)).toEqual(["clock_out"]);
  });

  it("fills in the days since a run of weeks ago", () => {
    const last = missingEvents(amina, null, brusselsTime("2026-12-02", 14 * 60)).at(
      -1,
    )!;
    const events = missingEvents(amina, last, now);
    expectSequence(events, last);
    expect(new Set(events.map(({ at }) => dayKey(at))).size).toBeGreaterThan(14);
  });

  it("leaves one shift open for the forgetful one and closes it the next time", () => {
    const first = missingEvents(forgetful, null, brusselsTime("2026-12-23", 7 * 60));
    expect(first.at(-1)!.type).not.toBe("clock_out");
    expect(dayKey(first.at(-1)!.at)).toBe("2026-12-22");
    const next = missingEvents(
      forgetful,
      first.at(-1)!,
      brusselsTime("2026-12-28", 14 * 60),
    );
    expectSequence(next, first.at(-1)!);
    expect(next[0]!.type).toBe("clock_out");
  });

  it("closes a shift that a tester left on a break, and leaves today to them", () => {
    const last: DemoEvent = {
      type: "break_start",
      at: brusselsTime("2026-12-21", 19 * 60),
    };
    const events = missingEvents(DEMO_EMPLOYEE, last, now, true);
    expectSequence(events, last);
    expect(events.map(({ at }) => dayKey(at))).not.toContain("2026-12-23");
  });

  it("gives the same times every run", () => {
    expect(dayEvents(amina, "2026-12-22")).toEqual(dayEvents(amina, "2026-12-22"));
  });
});

describe("demoRefusal", () => {
  const hosted = {
    apiHost: "abcdef.supabase.co",
    databaseHost: "db.abcdef.supabase.co",
    databaseUser: "postgres",
    organizations: [DEMO_ORG],
    mark: PREVIEW_MARK,
  };

  it("allows an empty database or the demo itself", () => {
    expect(demoRefusal(hosted)).toBeNull();
    expect(demoRefusal({ ...hosted, organizations: [] })).toBeNull();
    expect(
      demoRefusal({
        ...hosted,
        databaseHost: "aws-0-eu-central-1.pooler.supabase.com",
        databaseUser: "postgres.abcdef",
      }),
    ).toBeNull();
  });

  it("refuses next to a real company", () => {
    expect(
      demoRefusal({ ...hosted, organizations: [DEMO_ORG, "Echte Zaak"] }),
    ).toContain("1 andere");
  });

  it("refuses a hosted database that nobody marked as a preview, also an empty one", () => {
    for (const mark of [null, "default administrative connection database"]) {
      expect(demoRefusal({ ...hosted, organizations: [], mark })).toContain(
        "niet gemarkeerd als preview",
      );
    }
  });

  it("needs no mark on the local stack", () => {
    const local = { apiHost: "127.0.0.1", databaseHost: "127.0.0.1", mark: null };
    expect(demoRefusal({ ...hosted, ...local })).toBeNull();
  });

  it("refuses an API and a database of two projects", () => {
    for (const change of [
      { databaseHost: "db.other.supabase.co" },
      { databaseHost: "127.0.0.1" },
      { apiHost: "127.0.0.1" },
      { databaseHost: "evil.example", databaseUser: "postgres.abcdef" },
    ]) {
      expect(demoRefusal({ ...hosted, ...change })).toContain("hetzelfde project");
    }
  });
});

describe("parseDemoArgs", () => {
  it("needs a real owner address and takes an optional employee", () => {
    expect(parseDemoArgs([]).ok).toBe(false);
    expect(parseDemoArgs(["--owner", "geen-adres"]).ok).toBe(false);
    expect(parseDemoArgs(["--owner", "a@b.be", "--employee", "A@b.be"]).ok).toBe(false);
    expect(parseDemoArgs(["--ownr", "a@b.be"]).ok).toBe(false);
    expect(
      parseDemoArgs(["--owner", "A@b.be", "--employee", "c@b.be", "--confirm"]),
    ).toEqual({
      ok: true,
      options: { owner: "a@b.be", employee: "c@b.be", envFile: null, confirm: true },
    });
  });
});
