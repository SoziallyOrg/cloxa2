import { describe, expect, it } from "vitest";

import { mayPlan } from "./plan-access";

const target = (employeeId: string, role?: "owner" | "admin" | "employee") => ({
  employeeId,
  userId: "u",
  role,
});

describe("mayPlan", () => {
  it("never offers a manager their own planned hours", () => {
    expect(mayPlan({ role: "manager", employeeId: "me" }, target("me"))).toBe(false);
  });

  it("offers a manager employees and people without a login, not an owner or admin", () => {
    const manager = { role: "manager", employeeId: "me" } as const;
    expect(mayPlan(manager, target("a", "employee"))).toBe(true);
    expect(mayPlan(manager, { employeeId: "b", userId: null, role: undefined })).toBe(
      true,
    );
    expect(mayPlan(manager, target("c", "admin"))).toBe(false);
    expect(mayPlan(manager, target("d", "owner"))).toBe(false);
  });

  it("leaves owners and admins what they could do, also for themselves", () => {
    expect(mayPlan({ role: "admin", employeeId: "me" }, target("me", "admin"))).toBe(
      true,
    );
    expect(mayPlan({ role: "admin", employeeId: "me" }, target("o", "owner"))).toBe(
      true,
    );
    expect(mayPlan({ role: "owner", employeeId: "me" }, target("me", "owner"))).toBe(
      true,
    );
  });
});
