import { describe, expect, it } from "vitest";

import type { Role } from "@/lib/auth/routing";

import { leaverGraceEnd, loadTargetRoles, mayCorrect } from "./correct-access";

const ME = "me";
const THEM = "them";

const viewer = (role: Role, employeeId: string | null = null) => ({ role, employeeId });
const target = (
  role: Role | undefined,
  userId: string | null = "u",
  inactive = false,
) => ({
  employeeId: THEM,
  userId,
  role,
  inactive,
});

describe("mayCorrect", () => {
  it("never offers it for someone who left or was anonymised", () => {
    expect(mayCorrect(viewer("owner"), target("employee", "u", true))).toBe(false);
  });

  it("only an owner corrects their own record", () => {
    const own = { employeeId: ME, userId: "u", role: undefined };
    expect(mayCorrect(viewer("owner", ME), own)).toBe(true);
    expect(mayCorrect(viewer("admin", ME), own)).toBe(false);
    expect(mayCorrect(viewer("manager", ME), own)).toBe(false);
  });

  it("an owner corrects anyone else", () => {
    for (const role of ["owner", "admin", "manager", "employee"] as const) {
      expect(mayCorrect(viewer("owner", ME), target(role))).toBe(true);
    }
  });

  it("an admin corrects anyone but an owner", () => {
    expect(mayCorrect(viewer("admin", ME), target("owner"))).toBe(false);
    expect(mayCorrect(viewer("admin", ME), target("admin"))).toBe(true);
    expect(mayCorrect(viewer("admin", ME), target("manager"))).toBe(true);
    expect(mayCorrect(viewer("admin", ME), target("employee"))).toBe(true);
    expect(mayCorrect(viewer("admin", ME), target(undefined, null))).toBe(true);
  });

  it("a manager corrects employees and people without a login", () => {
    expect(mayCorrect(viewer("manager", ME), target("employee"))).toBe(true);
    expect(mayCorrect(viewer("manager", ME), target(undefined, null))).toBe(true);
    expect(mayCorrect(viewer("manager", ME), target("manager"))).toBe(false);
    expect(mayCorrect(viewer("manager", ME), target("admin"))).toBe(false);
    expect(mayCorrect(viewer("manager", ME), target("owner"))).toBe(false);
  });

  it("a manager is offered it when a login's role is unreadable (the database decides)", () => {
    expect(mayCorrect(viewer("manager", ME), target(undefined, "u"))).toBe(true);
  });

  it("an employee is never offered it", () => {
    expect(mayCorrect(viewer("employee", ME), target("employee"))).toBe(false);
  });
});

describe("leaverGraceEnd", () => {
  it("is left_at + 30 days while the window is open", () => {
    expect(leaverGraceEnd("2026-12-01", null, "2026-12-01")).toBe("2026-12-31");
    expect(leaverGraceEnd("2026-12-01", null, "2026-12-31")).toBe("2026-12-31");
  });

  it("closes on day 31", () => {
    expect(leaverGraceEnd("2026-12-01", null, "2027-01-01")).toBeNull();
  });

  it("does not apply to people in service or anonymised people", () => {
    expect(leaverGraceEnd(null, null, "2026-12-10")).toBeNull();
    expect(
      leaverGraceEnd("2026-12-01", "2026-12-05T10:00:00Z", "2026-12-10"),
    ).toBeNull();
  });

  it("counts calendar days across a DST change", () => {
    expect(leaverGraceEnd("2026-10-20", null, "2026-11-19")).toBe("2026-11-19");
    expect(leaverGraceEnd("2026-10-20", null, "2026-11-20")).toBeNull();
  });
});

describe("loadTargetRoles", () => {
  it("asks for the roles of a large team in groups", async () => {
    const ids = Array.from({ length: 230 }, (_, at) => `u${at}`);
    const sizes: number[] = [];
    const builder = {
      select: () => builder,
      eq: () => builder,
      in: (_column: string, values: string[]) => {
        sizes.push(values.length);
        return Promise.resolve({
          data: values.map((id) => ({ user_id: id, role: "employee" })),
          error: null,
        });
      },
    };
    const client = { from: () => builder } as unknown as Parameters<
      typeof loadTargetRoles
    >[0];
    const roles = await loadTargetRoles(client, "owner", "org", ids);
    expect(sizes).toEqual([100, 100, 30]);
    expect(roles.size).toBe(230);
  });
});
