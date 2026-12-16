import { describe, expect, it } from "vitest";

import {
  validateInviteExistingForm,
  validateInviteForm,
  type InviteFormInput,
} from "./invite-form";

const VALID: InviteFormInput = {
  displayName: "Jan Jansen",
  email: "jan@demo.test",
  statute: "bediende",
  role: "employee",
  siteIds: ["11111111-1111-4111-8111-111111111111"],
};

describe("validateInviteForm", () => {
  it("accepts a valid employee invite", () => {
    const result = validateInviteForm(VALID, false);
    expect(result.ok).toBe(true);
    expect(result.values?.email).toBe("jan@demo.test");
  });

  it("lowercases the email", () => {
    const result = validateInviteForm({ ...VALID, email: "JAN@Demo.Test" }, false);
    expect(result.values?.email).toBe("jan@demo.test");
  });

  it("rejects an empty name", () => {
    const result = validateInviteForm({ ...VALID, displayName: "  " }, false);
    expect(result.ok).toBe(false);
    expect(result.fieldErrors["displayName"]).toBeDefined();
  });

  it("rejects an invalid email", () => {
    const result = validateInviteForm({ ...VALID, email: "not-an-email" }, false);
    expect(result.ok).toBe(false);
    expect(result.fieldErrors["email"]).toBeDefined();
  });

  it("requires at least one site", () => {
    const result = validateInviteForm({ ...VALID, siteIds: [] }, false);
    expect(result.ok).toBe(false);
    expect(result.fieldErrors["siteIds"]).toBeDefined();
  });

  it("blocks a manager from inviting a manager or admin", () => {
    const result = validateInviteForm({ ...VALID, role: "manager" }, false);
    expect(result.ok).toBe(false);
    expect(result.fieldErrors["role"]).toBe("role_not_allowed");
  });

  it("allows an owner/admin to invite a manager", () => {
    const result = validateInviteForm({ ...VALID, role: "manager" }, true);
    expect(result.ok).toBe(true);
    expect(result.values?.role).toBe("manager");
  });

  it("lets only the owner invite an admin", () => {
    const asAdmin = validateInviteForm({ ...VALID, role: "admin" }, true);
    expect(asAdmin.ok).toBe(false);
    expect(asAdmin.fieldErrors["role"]).toBe("role_not_allowed");
    expect(validateInviteForm({ ...VALID, role: "admin" }, true, true).ok).toBe(true);
  });

  it("treats a blank employee code as absent", () => {
    const result = validateInviteForm({ ...VALID, employeeCode: "  " }, false);
    expect(result.values?.employeeCode).toBeUndefined();
  });
});

describe("validateInviteExistingForm", () => {
  it("takes only an e-mail address, lowercased, and defaults to employee", () => {
    const result = validateInviteExistingForm({ email: " JAN@Demo.Test " }, false);
    expect(result.ok).toBe(true);
    expect(result.values).toEqual({ email: "jan@demo.test", role: "employee" });
  });

  it("refuses an invalid address and any field of the record itself", () => {
    expect(
      validateInviteExistingForm({ email: "nope" }, false).fieldErrors["email"],
    ).toBeDefined();
    const withName = validateInviteExistingForm(
      { email: "jan@demo.test", displayName: "Andere" } as never,
      false,
    );
    expect(withName.ok).toBe(false);
  });

  it("lets only owners and admins pick another role", () => {
    expect(
      validateInviteExistingForm({ email: "jan@demo.test", role: "manager" }, false)
        .fieldErrors["role"],
    ).toBe("role_not_allowed");
    expect(
      validateInviteExistingForm({ email: "jan@demo.test", role: "manager" }, true).ok,
    ).toBe(true);
  });

  it("lets only the owner pick admin", () => {
    expect(
      validateInviteExistingForm({ email: "jan@demo.test", role: "admin" }, true)
        .fieldErrors["role"],
    ).toBe("role_not_allowed");
    expect(
      validateInviteExistingForm({ email: "jan@demo.test", role: "admin" }, true, true)
        .ok,
    ).toBe(true);
  });
});
