import { describe, expect, it } from "vitest";

import { validatePersonForm } from "./people-form";

const SITE_A = "11111111-1111-4111-8111-111111111111";
const SITE_B = "22222222-2222-4222-8222-222222222222";

describe("validatePersonForm", () => {
  it("trims the name and drops an empty code", () => {
    const result = validatePersonForm({
      displayName: "  Schoonmaak Sofie ",
      employeeCode: "   ",
      siteIds: [SITE_A],
    });
    expect(result.ok).toBe(true);
    expect(result.values).toEqual({
      displayName: "Schoonmaak Sofie",
      siteIds: [SITE_A],
    });
  });

  it("keeps a code and several sites", () => {
    const result = validatePersonForm({
      displayName: "Karim",
      employeeCode: " K-2 ",
      siteIds: [SITE_A, SITE_B],
    });
    expect(result.values?.employeeCode).toBe("K-2");
    expect(result.values?.siteIds).toEqual([SITE_A, SITE_B]);
  });

  it("requires a name and at least one site", () => {
    const result = validatePersonForm({ displayName: " ", siteIds: [] });
    expect(result.ok).toBe(false);
    expect(result.fieldErrors["displayName"]).toBeDefined();
    expect(result.fieldErrors["siteIds"]).toBeDefined();
  });

  it("refuses a duplicate or malformed site id and an over-long code", () => {
    expect(
      validatePersonForm({ displayName: "X", siteIds: [SITE_A, SITE_A] }).fieldErrors[
        "siteIds"
      ],
    ).toBeDefined();
    expect(validatePersonForm({ displayName: "X", siteIds: ["nope"] }).ok).toBe(false);
    expect(
      validatePersonForm({
        displayName: "X",
        employeeCode: "x".repeat(65),
        siteIds: [SITE_A],
      }).fieldErrors["employeeCode"],
    ).toBeDefined();
  });

  it("refuses unknown fields such as an organization id", () => {
    expect(
      validatePersonForm({
        displayName: "X",
        siteIds: [SITE_A],
        organizationId: SITE_B,
      }).ok,
    ).toBe(false);
  });
});
