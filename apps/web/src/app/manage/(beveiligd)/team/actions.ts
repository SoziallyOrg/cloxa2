"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createStaff, revokeInvitation, signOutEverywhere } from "@cloxa/db";
import type { CatalogKey } from "@cloxa/i18n";

import { requireManager } from "@/lib/auth/context";
import {
  mapInviteError,
  mapPersonError,
  type ManageActionResult,
} from "@/lib/manage/errors";
import { resendInviteMail, sendInvite } from "@/lib/manage/invite";
import { validateInviteForm, type InviteFormInput } from "@/lib/manage/invite-form";
import { validateStaffForm, type StaffFormInput } from "@/lib/manage/people-form";
import { createClient } from "@/lib/supabase/server";

export interface InviteActionResult {
  readonly ok: boolean;
  readonly errorKey?: string;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

export async function inviteMemberAction(
  input: InviteFormInput,
): Promise<InviteActionResult> {
  const context = await requireManager();
  const canInvitePrivilegedRoles =
    context.membership.role === "owner" || context.membership.role === "admin";
  const validated = validateInviteForm(
    input,
    canInvitePrivilegedRoles,
    context.membership.role === "owner",
  );
  if (!validated.ok || !validated.values) {
    return { ok: false, fieldErrors: validated.fieldErrors };
  }

  const supabase = await createClient();
  try {
    await sendInvite(supabase, {
      organizationId: context.membership.organizationId,
      email: validated.values.email,
      role: validated.values.role,
      displayName: validated.values.displayName,
      siteIds: validated.values.siteIds,
      statute: validated.values.statute,
      ...(validated.values.employeeCode
        ? { employeeCode: validated.values.employeeCode }
        : {}),
    });
  } catch (error) {
    const errorKey = mapInviteError(error, context.membership.role);
    // The mail limit leaves the invitation open: show it in the list for a resend.
    if (errorKey === "manageTeam.errorMailLimit") revalidatePath("/manage/team");
    return { ok: false, errorKey };
  }

  revalidatePath("/manage/team");
  return { ok: true };
}

export interface StaffActionResult {
  readonly ok: boolean;
  readonly errorKey?: CatalogKey;
  readonly fieldErrors?: Readonly<Record<string, string>>;
  /** The new person: the sheet goes on to their kiosk PIN. */
  readonly employeeId?: string;
}

/**
 * Adds a person without a login (clocks on the kiosk). The organization comes
 * from the caller membership; the database decides who may (scope, MFA).
 */
export async function addStaffAction(
  input: StaffFormInput,
): Promise<StaffActionResult> {
  const context = await requireManager();
  const validated = validateStaffForm(input);
  if (!validated.ok || !validated.values) {
    return { ok: false, fieldErrors: validated.fieldErrors };
  }

  let employeeId: string;
  try {
    employeeId = await createStaff(await createClient(), {
      organizationId: context.membership.organizationId,
      displayName: validated.values.displayName,
      siteIds: validated.values.siteIds,
      statute: validated.values.statute,
      ...(validated.values.employeeCode
        ? { employeeCode: validated.values.employeeCode }
        : {}),
    });
  } catch (error) {
    return { ok: false, errorKey: mapPersonError(error) };
  }

  revalidatePath("/manage/team");
  return { ok: true, employeeId };
}

const idSchema = z.uuid();

export async function revokeInvitationAction(
  formData: FormData,
): Promise<ManageActionResult> {
  await requireManager();
  const parsed = idSchema.safeParse(formData.get("id"));
  if (!parsed.success) return { ok: false, errorKey: "manageTeam.revokeError" };
  const supabase = await createClient();
  try {
    await revokeInvitation(supabase, { id: parsed.data });
  } catch {
    return { ok: false, errorKey: "manageTeam.revokeError" };
  }
  revalidatePath("/manage/team");
  return { ok: true };
}

/** "Opnieuw versturen": renews the invitation and mails it again. */
export async function resendInvitationAction(
  formData: FormData,
): Promise<ManageActionResult> {
  await requireManager();
  const parsed = idSchema.safeParse(formData.get("id"));
  if (!parsed.success) return { ok: false, errorKey: "manageTeam.errorGeneric" };
  try {
    await resendInviteMail(await createClient(), parsed.data);
  } catch (error) {
    return { ok: false, errorKey: mapInviteError(error) };
  }
  revalidatePath("/manage/team");
  return { ok: true };
}

export async function signOutEverywhereAction(
  formData: FormData,
): Promise<ManageActionResult> {
  await requireManager();
  const parsed = idSchema.safeParse(formData.get("employeeId"));
  if (!parsed.success) return { ok: false, errorKey: "manageEmployee.signOutError" };
  const supabase = await createClient();
  try {
    await signOutEverywhere(supabase, { employeeId: parsed.data });
  } catch {
    return { ok: false, errorKey: "manageEmployee.signOutError" };
  }
  revalidatePath("/manage/team");
  return { ok: true };
}
