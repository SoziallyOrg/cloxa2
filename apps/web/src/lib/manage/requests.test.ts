import { describe, expect, it } from "vitest";

import { actorLine, resolveActorName } from "./requests";

const names = new Map([["u1", "Jan"]]);

describe("resolveActorName", () => {
  it("uses the employee name of that user", () => {
    expect(resolveActorName(names, "u1")).toBe("Jan");
  });
  it("falls back for unknown users and null", () => {
    expect(resolveActorName(names, "u2")).toBe("een beheerder");
    expect(resolveActorName(names, null)).toBe("een beheerder");
  });
});

describe("actorLine", () => {
  const base = {
    employeeName: "Anna",
    requestedByName: "Jan",
    decidedByName: null,
    status: "pending" as const,
  };
  it("names no decider for a withdrawn request", () => {
    expect(
      actorLine({
        ...base,
        origin: "employee",
        status: "pending",
        decidedByName: "Anna",
      }),
    ).toBeNull();
  });

  it("a manager correction names the manager only", () => {
    expect(
      actorLine({
        ...base,
        origin: "manager",
        status: "approved",
        decidedByName: "Jan",
      }),
    ).toBe("Aangepast door Jan");
  });
  it("an employee request names both once decided", () => {
    expect(
      actorLine({
        ...base,
        origin: "employee",
        status: "approved",
        decidedByName: "Jan",
      }),
    ).toBe("Gevraagd door Anna · goedgekeurd door Jan");
    expect(
      actorLine({
        ...base,
        origin: "employee",
        status: "rejected",
        decidedByName: "Jan",
      }),
    ).toBe("Gevraagd door Anna · geweigerd door Jan");
  });
  it("an open employee request has no line", () => {
    expect(actorLine({ ...base, origin: "employee" })).toBeNull();
  });
});
