/**
 * Who is offered "Correctie toevoegen" for whom. Display logic only: the
 * database (`rpc_manager_correct`, ADR 010) enforces the same rules, so a
 * wrong guess here never lets a correction through, it only shows or hides a
 * button.
 */
import type { CloxaClient } from "@cloxa/db";

import { isRole, type Role } from "@/lib/auth/routing";
import { addDays } from "@/lib/corrections/days";
import { idGroups, mapWithLimit } from "@/lib/supabase/groups";

export interface CorrectionTarget {
  readonly employeeId: string;
  /** `null`: a person without a login (kiosk only). */
  readonly userId: string | null;
  /** Their role, when the viewer can read it; `undefined` when not. */
  readonly role: Role | undefined;
  /**
   * Anonymised, or left and past the grace window (`leaverGraceEnd` is
   * null): nothing to correct any more. A leaver inside the window is not
   * inactive here.
   */
  readonly inactive?: boolean;
}

/** Managers may still correct a leaver's hours this many days after `left_at` (ADR 010). */
export const LEAVER_GRACE_DAYS = 30;

/**
 * The last day (YYYY-MM-DD, inclusive) on which the hours of someone who left
 * can still be corrected, or `null` when it does not apply: still in service,
 * anonymised, or the window has closed. Mirrors `private.leaver_grace_open`:
 * open while today <= left_at + 30. Keys are the organisation's day
 * (Brussels); the database decides.
 */
export function leaverGraceEnd(
  leftAt: string | null,
  anonymisedAt: string | null,
  todayKey: string,
): string | null {
  if (leftAt === null || anonymisedAt !== null) return null;
  const end = addDays(leftAt, LEAVER_GRACE_DAYS);
  return todayKey <= end ? end : null;
}

export interface CorrectionViewer {
  readonly role: Role;
  /** The viewer's own employee row, if any. */
  readonly employeeId: string | null;
}

/**
 * - nobody corrects someone anonymised or who left more than 30 days ago;
 * - nobody but an owner corrects their own record;
 * - an owner corrects anyone, an admin anyone but an owner;
 * - a manager only employees and people without a login. A login-holder's
 *   role is unreadable for a manager, so they are offered it and the
 *   database has the final say.
 */
export function mayCorrect(
  viewer: CorrectionViewer,
  target: CorrectionTarget,
): boolean {
  if (target.inactive) return false;
  if (viewer.role === "employee") return false;
  if (viewer.employeeId !== null && viewer.employeeId === target.employeeId) {
    return viewer.role === "owner";
  }
  if (viewer.role === "owner") return true;
  if (viewer.role === "admin") return target.role !== "owner";
  if (target.userId === null) return true;
  return target.role === undefined || target.role === "employee";
}

/**
 * The roles of the given people, for owners and admins only (managers cannot
 * read memberships, so they get an empty map).
 */
export async function loadTargetRoles(
  supabase: CloxaClient,
  viewerRole: Role,
  organizationId: string,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, Role>> {
  const roles = new Map<string, Role>();
  if ((viewerRole !== "owner" && viewerRole !== "admin") || userIds.length === 0) {
    return roles;
  }
  // The logins of a large team do not fit in one address.
  const results = await mapWithLimit(idGroups(userIds), 4, (ids) =>
    supabase
      .from("memberships")
      .select("user_id, role")
      .eq("organization_id", organizationId)
      .in("user_id", ids),
  );
  for (const { data, error } of results) {
    if (error) throw new Error(`memberships_unavailable:${error.code}`);
    for (const row of data ?? []) {
      if (row.user_id && isRole(row.role)) roles.set(row.user_id, row.role);
    }
  }
  return roles;
}
