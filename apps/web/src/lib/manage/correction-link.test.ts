import { describe, expect, it } from "vitest";

import {
  correctedEmployeeId,
  correctionDoneHref,
  correctionHref,
  correctionReturn,
  defaultSiteId,
  employeeBackTarget,
  employeeHref,
  parseCorrectionPrefill,
  parseEmployeeReturn,
  parseReturnPlace,
  returnHref,
  returnQuery,
  scheduleHref,
  type ReturnPlace,
} from "./correction-link";
import type { OverviewState } from "./overviews";

const ID = "11111111-1111-4111-8111-111111111111";
const SITE = "22222222-2222-4222-8222-222222222222";

const params = (href: string) =>
  Object.fromEntries(new URL(href, "https://x.test").searchParams);

describe("parseCorrectionPrefill", () => {
  it("reads a forgotten clock-out with its day and return", () => {
    expect(
      parseCorrectionPrefill({ soort: "einde", datum: "2026-10-01", terug: "vandaag" }),
    ).toMatchObject({ date: "2026-10-01", forgotClockOut: true, returnTo: "vandaag" });
  });

  it("reads a plain day (per-shift Aanpassen)", () => {
    expect(parseCorrectionPrefill({ datum: "2026-10-01" })).toMatchObject({
      date: "2026-10-01",
      forgotClockOut: false,
      returnTo: "medewerker",
    });
  });

  it("ignores unknown and invalid values", () => {
    expect(
      parseCorrectionPrefill({
        soort: "begin",
        datum: "2026-13-45",
        terug: "https://evil.test",
      }),
    ).toMatchObject({ date: null, forgotClockOut: false, returnTo: "medewerker" });
    expect(parseCorrectionPrefill({ datum: "gisteren" }).date).toBeNull();
    expect(parseCorrectionPrefill({ datum: "2026-02-30" }).date).toBeNull();
  });

  it("needs a valid day for a forgotten clock-out", () => {
    expect(parseCorrectionPrefill({ soort: "einde" }).forgotClockOut).toBe(false);
    expect(parseCorrectionPrefill({ soort: "einde", datum: "x" }).forgotClockOut).toBe(
      false,
    );
  });

  it("takes the first of repeated values", () => {
    expect(parseCorrectionPrefill({ datum: ["2026-10-01", "2026-10-02"] }).date).toBe(
      "2026-10-01",
    );
  });

  it("ignores days outside the bounds", () => {
    const bounds = { earliest: "2026-08-01", latest: "2026-10-03" };
    expect(parseCorrectionPrefill({ datum: "2026-10-03" }, bounds).date).toBe(
      "2026-10-03",
    );
    expect(parseCorrectionPrefill({ datum: "2026-10-04" }, bounds).date).toBeNull();
    expect(
      parseCorrectionPrefill({ datum: "2020-01-01", soort: "einde" }, bounds),
    ).toMatchObject({ date: null, forgotClockOut: false });
  });
});

describe("correctionReturn", () => {
  it("is one of three fixed places", () => {
    expect(correctionReturn("vandaag")).toBe("vandaag");
    expect(correctionReturn("medewerker")).toBe("medewerker");
    expect(correctionReturn("week")).toBe("week");
    expect(correctionReturn("/manage/team")).toBe("medewerker");
    expect(correctionReturn(undefined)).toBe("medewerker");
  });
});

describe("correctionHref", () => {
  it("is plain without options", () => {
    expect(correctionHref(ID)).toBe(`/manage/medewerker/${ID}/correctie`);
  });

  it("carries a forgotten clock-out, and the overview it came from with its filters", () => {
    const href = correctionHref(ID, {
      date: "2026-10-01",
      forgotClockOut: true,
      returnTo: "vandaag",
      origin: { place: "vandaag", filters: { site: SITE, toon: "aandacht" } },
    });
    expect(href).toBe(
      `/manage/medewerker/${ID}/correctie?soort=einde&datum=2026-10-01&terug=vandaag&site=${SITE}&toon=aandacht`,
    );
    const prefill = parseCorrectionPrefill(params(href));
    expect(prefill).toMatchObject({ date: "2026-10-01", forgotClockOut: true });
    expect(correctionDoneHref(prefill, ID)).toBe(
      `/manage?site=${SITE}&toon=aandacht&gecorrigeerd=${ID}`,
    );
  });
});

describe("coming back after a correction", () => {
  const places: ReturnPlace[] = [
    {
      returnTo: "week",
      origin: {
        place: "week",
        week: "2026-W40",
        filters: { site: SITE, toon: "open" },
      },
      tot: null,
    },
    {
      returnTo: "vandaag",
      origin: { place: "vandaag", filters: { site: null, toon: "pauze" } },
      tot: null,
    },
    {
      returnTo: "medewerker",
      origin: { place: "team", filters: { toon: "uit-dienst", site: SITE } },
      tot: "2026-09-01",
    },
    { returnTo: "medewerker", origin: null, tot: null },
  ];

  it("reads back what the link carried, for every place", () => {
    for (const place of places) {
      const back = parseReturnPlace(returnQuery(place));
      expect(returnHref(back, ID)).toBe(returnHref(place, ID));
    }
    expect(places.map((place) => returnHref(place, ID))).toEqual([
      `/manage/week?week=2026-W40&site=${SITE}&toon=open`,
      "/manage?toon=pauze",
      `/manage/medewerker/${ID}?van=team&toon=uit-dienst&site=${SITE}&tot=2026-09-01`,
      `/manage/medewerker/${ID}`,
    ]);
  });

  it("names the corrected employee, and nobody else", () => {
    expect(correctionDoneHref(parseReturnPlace({ terug: "week" }), ID)).toBe(
      `/manage/week?gecorrigeerd=${ID}`,
    );
    expect(correctionDoneHref(parseReturnPlace({}), ID)).toBe(
      `/manage/medewerker/${ID}?gecorrigeerd=${ID}`,
    );
    expect(correctedEmployeeId(ID)).toBe(ID);
    expect(correctedEmployeeId("nope")).toBeNull();
    expect(correctedEmployeeId(undefined)).toBeNull();
  });

  it("never follows a free address or keeps free text", () => {
    const place = parseReturnPlace({
      terug: "https://evil.test",
      van: "//evil.test",
      week: "../../etc",
      site: "Amina Peeters",
      toon: "javascript:alert(1)",
      tot: "gisteren",
    });
    expect(returnHref(place, ID)).toBe(`/manage/medewerker/${ID}`);
    expect(
      returnHref(parseReturnPlace({ terug: "week", week: "2026-W99", site: "x" }), ID),
    ).toBe("/manage/week");
  });
});

describe("the overview an employee's page was opened from", () => {
  const cases: { origin: OverviewState; query: string; back: string }[] = [
    {
      origin: { place: "vandaag", filters: { site: SITE, toon: "werkt" } },
      query: `van=vandaag&site=${SITE}&toon=werkt`,
      back: `/manage?site=${SITE}&toon=werkt`,
    },
    {
      origin: { place: "week", week: "2026-W40", filters: { toon: "missing" } },
      query: "van=week&week=2026-W40&toon=missing",
      back: "/manage/week?week=2026-W40&toon=missing",
    },
    {
      origin: {
        place: "team",
        filters: { toon: "actief", statuut: "student", sort: "klok", dir: "desc" },
      },
      query: "van=team&statuut=student&sort=klok&dir=desc",
      back: "/manage/team?statuut=student&sort=klok&dir=desc",
    },
    {
      origin: { place: "vragen", filters: { tab: "decided", type: "add", meer: "3" } },
      query: "van=vragen&tab=decided&type=add&meer=3",
      back: "/manage/vragen?tab=decided&type=add&meer=3",
    },
  ];

  it("travels along and leads back to the same list", () => {
    for (const { origin, query, back } of cases) {
      const href = employeeHref(ID, origin);
      expect(href).toBe(`/manage/medewerker/${ID}?${query}`);
      expect(employeeBackTarget(parseEmployeeReturn(params(href))).href).toBe(back);
      expect(scheduleHref(ID, origin)).toBe(
        `/manage/medewerker/${ID}/rooster?${query}`,
      );
    }
    expect(employeeHref(ID, cases[2]!.origin, { tot: "2026-09-01" })).toContain(
      "&tot=2026-09-01",
    );
  });

  it("reads `toon` as the list it belongs to", () => {
    // "uit-dienst" is a list of Team, not a filter of Week.
    expect(
      employeeBackTarget(parseEmployeeReturn({ van: "week", toon: "uit-dienst" })).href,
    ).toBe("/manage/week");
  });

  it("falls back to Team for a bookmark", () => {
    expect(parseEmployeeReturn({})).toBeNull();
    expect(employeeBackTarget(null)).toEqual({
      href: "/manage/team",
      label: "manageTeam.heading",
    });
    expect(employeeHref(ID)).toBe(`/manage/medewerker/${ID}`);
  });
});

describe("defaultSiteId", () => {
  const sites = [{ id: "a" }, { id: "b" }];
  const day = (at: number) => (at < 100 ? "d1" : "d2");

  it("takes the site of the day's last registration", () => {
    const events = [
      { siteId: "a", occurredAt: 10 },
      { siteId: "b", occurredAt: 20 },
      { siteId: "a", occurredAt: 150 },
    ];
    expect(defaultSiteId(events, sites, day, "d1")).toBe("b");
    expect(defaultSiteId(events, sites, day, null)).toBe("a");
  });

  it("falls back to the first assigned site", () => {
    expect(defaultSiteId([], sites, day, "d1")).toBe("a");
    expect(defaultSiteId([{ siteId: "gone", occurredAt: 1 }], sites, day, null)).toBe(
      "a",
    );
    expect(defaultSiteId([], [], day, null)).toBeNull();
  });
});
