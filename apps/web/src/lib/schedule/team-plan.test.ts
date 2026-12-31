import { describe, expect, it } from "vitest";

import { parseListParams } from "@/lib/list/filter-state";

import {
  firstMonday,
  planWeeks,
  TEAM_PLAN_SPEC,
  teamPlanCsv,
  weekOf,
  type PlanPerson,
} from "./team-plan";

const row = (day: string, start: string, end: string) => ({
  day,
  start_at: `${day}T${start}:00+01:00`,
  end_at: `${day}T${end}:00+01:00`,
});
const person: PlanPerson = {
  id: "a",
  name: "=Lotte; De Smet",
  code: "12",
  sites: ["Winkel", "Atelier"],
  rows: [
    row("2026-12-29", "08:00", "12:00"),
    row("2026-12-29", "13:00", "16:30"),
    row("2027-01-05", "08:00", "12:00"),
  ],
};

describe("the weeks shown", () => {
  it("start on the Monday of the chosen day, else of this week", () => {
    expect(firstMonday(undefined, "2026-12-30")).toBe("2026-12-28");
    expect(firstMonday("2027-01-07", "2026-12-30")).toBe("2027-01-04");
    expect(firstMonday("onzin", "2026-12-30")).toBe("2026-12-28");
    expect(firstMonday("1999-01-01", "2026-12-30")).toBe("2026-12-28");
  });

  it("are one, or two or four when asked", () => {
    const weeks = (weken?: string) =>
      planWeeks("2026-12-28", parseListParams(TEAM_PLAN_SPEC, { weken })).length;
    expect(weeks()).toBe(1);
    expect(weeks("4")).toBe(4);
    expect(weeks("99")).toBe(1);
  });
});

describe("weekOf", () => {
  it("has seven days and only the hours of that week", () => {
    const week = weekOf(person, { from: "2026-12-28", to: "2027-01-03" });
    expect(week.days).toHaveLength(7);
    expect(week.days[1]?.blocks).toEqual(["08:00–12:00", "13:00–16:30"]);
    expect(week.minutes).toBe(7.5 * 60);
  });
});

describe("teamPlanCsv", () => {
  it("has a line per block, and a name can be no formula", () => {
    const lines = teamPlanCsv([person]).split("\r\n");
    expect(lines[0]).toBe(
      "\uFEFFMedewerker;Personeelsnummer;Locaties;Dag;Van;Tot;Geplande uren",
    );
    expect(lines[1]).toBe(
      `"'=Lotte; De Smet";12;Winkel, Atelier;2026-12-29;08:00;12:00;4,00`,
    );
    expect(lines).toHaveLength(5);
  });
});
