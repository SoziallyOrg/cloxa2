import { describe, expect, it } from "vitest";

import { assignableRolesFor, roleChangeNotes } from "./member-role";

describe("assignableRolesFor", () => {
  it("lets the owner set admin, manager and employee, never owner", () => {
    for (const target of ["admin", "manager", "employee"]) {
      expect(assignableRolesFor("owner", target, false)).toEqual([
        "employee",
        "manager",
        "admin",
      ]);
    }
  });

  it("lets an admin switch only between employee and manager", () => {
    expect(assignableRolesFor("admin", "employee", false)).toEqual([
      "employee",
      "manager",
    ]);
    expect(assignableRolesFor("admin", "manager", false)).toEqual([
      "employee",
      "manager",
    ]);
    expect(assignableRolesFor("admin", "admin", false)).toEqual([]);
  });

  it("offers nothing for an owner, yourself or a manager as caller", () => {
    expect(assignableRolesFor("owner", "owner", false)).toEqual([]);
    expect(assignableRolesFor("admin", "owner", false)).toEqual([]);
    expect(assignableRolesFor("owner", "employee", true)).toEqual([]);
    expect(assignableRolesFor("manager", "employee", false)).toEqual([]);
    expect(assignableRolesFor("employee", "employee", false)).toEqual([]);
  });
});

describe("roleChangeNotes", () => {
  it("says nothing when the role stays", () => {
    expect(roleChangeNotes("manager", "manager")).toEqual([]);
  });

  it("explains a promotion to manager and its extra login code", () => {
    expect(roleChangeNotes("employee", "manager")).toEqual([
      "manageEmployee.roleNoteManager",
      "manageEmployee.roleNoteExtra",
    ]);
  });

  it("warns about the sign-out on a drop in rank", () => {
    expect(roleChangeNotes("admin", "manager")).toEqual([
      "manageEmployee.roleNoteManager",
      "manageEmployee.roleNoteLower",
    ]);
    expect(roleChangeNotes("manager", "employee")).toEqual([
      "manageEmployee.roleNoteLower",
    ]);
  });
});
