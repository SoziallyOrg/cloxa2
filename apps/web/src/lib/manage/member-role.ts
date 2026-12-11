/**
 * Who may give whom which role (owner decision 2026-12-10, ADR 014). Mirrors
 * `private.change_member_role`; the database has the last word. Used only to
 * decide what the person page offers, never as a check.
 */
import type { AssignableRole } from "@cloxa/db";
import type { CatalogKey } from "@cloxa/i18n";

export const ROLE_LABEL_KEY: Readonly<Record<string, CatalogKey>> = {
  employee: "manageTeam.roleEmployee",
  manager: "manageTeam.roleManager",
  admin: "manageTeam.roleAdmin",
  owner: "manageTeam.roleOwner",
};

const RANK: Readonly<Record<string, number>> = {
  employee: 1,
  manager: 2,
  admin: 3,
  owner: 4,
};

/**
 * The roles the caller may give the target, in display order; empty when the
 * role cannot be changed here: yourself, an owner, managers as caller, and an
 * admin target for an admin caller. The owner sets any role except owner; an
 * admin only switches between employee and manager.
 */
export function assignableRolesFor(
  callerRole: string,
  targetRole: string,
  isSelf: boolean,
): readonly AssignableRole[] {
  if (isSelf || targetRole === "owner") return [];
  if (callerRole === "owner") return ["employee", "manager", "admin"];
  if (
    callerRole === "admin" &&
    (targetRole === "manager" || targetRole === "employee")
  ) {
    return ["employee", "manager"];
  }
  return [];
}

/** What changes with the chosen role, as explanation keys (none when unchanged). */
export function roleChangeNotes(current: string, next: string): readonly CatalogKey[] {
  if (current === next || !(current in RANK) || !(next in RANK)) return [];
  const notes: CatalogKey[] = [];
  if (next === "manager") notes.push("manageEmployee.roleNoteManager");
  if (next === "admin") notes.push("manageEmployee.roleNoteAdmin");
  if (RANK[next]! < RANK[current]!) notes.push("manageEmployee.roleNoteLower");
  if (RANK[next]! > RANK[current]!) notes.push("manageEmployee.roleNoteExtra");
  return notes;
}
