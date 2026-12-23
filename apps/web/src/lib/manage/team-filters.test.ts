import { describe, expect, it } from "vitest";

import { parseListParams } from "@/lib/list/filter-state";

import {
  accessChoices,
  answerableValues,
  effectiveSort,
  filterTeam,
  sortTeam,
  TEAM_SPEC,
  type TeamFilterRow,
} from "./team-filters";

const SITE_A = "6f1c2f0e-1d8b-4a52-9c63-0a8f4b0f9d11";
const SITE_B = "0d4c7f3a-8a55-4e0e-9a7f-2b1c8d9e7f22";

function row(over: Partial<TeamFilterRow> & { name: string }): TeamFilterRow {
  return {
    statute: "bediende",
    access: "actief",
    siteIds: [SITE_A],
    lastClockMs: null,
    leftAt: null,
    ...over,
  };
}

const rows = [
  row({ name: "Chloe", lastClockMs: 300 }),
  row({ name: "Anna", statute: "student", siteIds: [SITE_B], lastClockMs: 100 }),
  row({ name: "Bram", access: "geschorst", siteIds: [SITE_A, SITE_B] }),
];

describe("filterTeam", () => {
  it("filters by site id, statute and access together", () => {
    const values = parseListParams(TEAM_SPEC, { site: SITE_B, statuut: "student" });
    expect(filterTeam(rows, "actief", values).map((r) => r.name)).toEqual(["Anna"]);
    const access = parseListParams(TEAM_SPEC, { toegang: "geschorst" });
    expect(filterTeam(rows, "actief", access).map((r) => r.name)).toEqual(["Bram"]);
  });

  it("keeps invitations that have the site (the invitation's own site ids)", () => {
    const invited = [row({ name: "Dina", access: "uitgenodigd", siteIds: [SITE_B] })];
    const values = parseListParams(TEAM_SPEC, { toon: "uitgenodigd", site: SITE_B });
    expect(filterTeam(invited, "uitgenodigd", values)).toHaveLength(1);
  });

  it("ignores the access filter outside the in-service segment", () => {
    const values = parseListParams(TEAM_SPEC, { toegang: "geschorst" });
    expect(filterTeam(rows, "uit-dienst", values)).toHaveLength(3);
  });

  it("drops an unknown site, statute or access instead of filtering on it", () => {
    const values = parseListParams(TEAM_SPEC, {
      site: "Centrum",
      statuut: "baas",
      toegang: "admin",
    });
    expect(filterTeam(rows, "actief", values)).toHaveLength(3);
  });
});

describe("access for a viewer who may not read memberships", () => {
  it("offers a manager only the missing PIN", () => {
    expect(accessChoices(false)).toEqual(["geen-pincode"]);
    expect(accessChoices(true)).toContain("uitgenodigd");
  });

  it("ignores any other access value from the URL", () => {
    const invited = parseListParams(TEAM_SPEC, { toegang: "uitgenodigd" });
    expect(answerableValues(invited, false).toegang).toBeNull();
    expect(answerableValues(invited, true).toegang).toBe("uitgenodigd");
    const noPin = parseListParams(TEAM_SPEC, { toegang: "geen-pincode" });
    expect(answerableValues(noPin, false).toegang).toBe("geen-pincode");
  });
});

describe("sortTeam", () => {
  it("sorts by name both ways", () => {
    expect(sortTeam(rows, "naam", "asc").map((r) => r.name)).toEqual([
      "Anna",
      "Bram",
      "Chloe",
    ]);
    expect(sortTeam(rows, "naam", "desc").map((r) => r.name)).toEqual([
      "Chloe",
      "Bram",
      "Anna",
    ]);
  });

  it("puts people without a last clock last, whichever way it runs", () => {
    expect(sortTeam(rows, "klok", "desc").map((r) => r.name)).toEqual([
      "Chloe",
      "Anna",
      "Bram",
    ]);
    expect(sortTeam(rows, "klok", "asc").map((r) => r.name)).toEqual([
      "Anna",
      "Chloe",
      "Bram",
    ]);
  });

  it("sorts leavers by their last day", () => {
    const left = [
      row({ name: "A", leftAt: "2026-01-10" }),
      row({ name: "B", leftAt: "2026-03-01" }),
    ];
    expect(sortTeam(left, "vertrek", "desc").map((r) => r.name)).toEqual(["B", "A"]);
  });
});

describe("effectiveSort", () => {
  it("falls back to name when the sort does not exist on the segment", () => {
    const values = parseListParams(TEAM_SPEC, { sort: "vertrek", dir: "desc" });
    expect(effectiveSort("actief", values)).toEqual({ sort: "naam", dir: "asc" });
    expect(effectiveSort("uit-dienst", values)).toEqual({
      sort: "vertrek",
      dir: "desc",
    });
  });
});
