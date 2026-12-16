import { describe, expect, it } from "vitest";

import { closedOrganizationNotice } from "./closed-organization";

describe("closedOrganizationNotice", () => {
  it("says nothing while the organization is open", () => {
    expect(closedOrganizationNotice(null)).toBeNull();
  });

  it("ignores a date it cannot read", () => {
    expect(closedOrganizationNotice("morgen")).toBeNull();
  });

  it("names the closing day and the last download day, 30 days later", () => {
    const notice = closedOrganizationNotice(
      "2026-12-11T10:00:00+00:00",
      new Date("2026-12-20T09:00:00Z"),
    );
    expect(notice).toEqual({
      closed: "11 december 2026",
      until: "10 januari 2027",
      expired: false,
    });
  });

  it("marks the period as over once the 30 days have passed", () => {
    const notice = closedOrganizationNotice(
      "2026-12-11T10:00:00+00:00",
      new Date("2027-01-10T10:00:00Z"),
    );
    expect(notice?.expired).toBe(true);
  });
});
