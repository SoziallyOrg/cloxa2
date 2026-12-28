"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";

import {
  changeMemberRole,
  managerCorrect,
  offboardEmployee,
  reinstateEmployee,
  RpcError,
  type RequestCorrectionInput,
  setEmployeeModuleData,
  setEmployeePin,
  setEmployeeStatute,
  setManagerSites,
  updateEmployee,
} from "@cloxa/db";
import type { CatalogKey } from "@cloxa/i18n";
import { fieldsFromForm, isModuleId, moduleById } from "@cloxa/modules";

import type { ModuleFieldsResult } from "@/components/modules/ModuleFieldsSheet";

import { requireManager } from "@/lib/auth/context";
import { pinErrorKey } from "@/lib/kiosk/errors";
import { pinFormProblem, type PinActionResult } from "@/lib/kiosk/pin";
import {
  correctionDoneHref,
  parseReturnPlace,
  returnHref,
} from "@/lib/manage/correction-link";
import { parseManagerCorrection } from "@/lib/manage/correct-input";
import {
  mapInviteError,
  mapManagerCorrectError,
  mapMemberRoleError,
  mapPersonError,
  type ManagerCorrectErrorKey,
} from "@/lib/manage/errors";
import { sendInviteToExisting } from "@/lib/manage/invite";
import {
  validateInviteExistingForm,
  type InviteExistingFormInput,
} from "@/lib/manage/invite-form";
import {
  validateManagerSitesForm,
  validatePersonForm,
  validateRoleForm,
  validateStatuteForm,
  type ManagerSitesFormInput,
  type PersonFormInput,
  type RoleFormInput,
  type StatuteFormInput,
} from "@/lib/manage/people-form";
import { mapOffboardError, type OffboardErrorKey } from "@/lib/manage/offboarding";
import { createClient } from "@/lib/supabase/server";

const employeeIdSchema = z.uuid();
const lastDaySchema = z.iso.date();

/**
 * A manager sets (or resets) an employee's kiosk PIN: the only way for staff
 * without a login. The database decides who may (scope, roles, fresh MFA).
 */
export async function setEmployeePinAction(
  employeeId: string,
  input: { pin: string; confirmation: string },
): Promise<PinActionResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "kiosk.pinErrorGeneric" };
  const pin = String(input.pin);
  const problem = pinFormProblem(pin, String(input.confirmation));
  if (problem) return { ok: false, errorKey: pinErrorKey(problem) };

  try {
    await setEmployeePin(await createClient(), { employeeId: id.data, pin });
  } catch (error) {
    return { ok: false, errorKey: pinErrorKey(error) };
  }
  revalidatePath(`/manage/medewerker/${id.data}`);
  return { ok: true };
}

export interface EditEmployeeResult {
  readonly ok: boolean;
  readonly errorKey?: CatalogKey;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

/**
 * "Gegevens wijzigen": name, code and sites (not the role). The employee comes
 * from the route (bound in the page); the database decides who may (scope,
 * roles, fresh MFA) and refuses people who left.
 */
export async function updateEmployeeAction(
  employeeId: string,
  input: PersonFormInput,
): Promise<EditEmployeeResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageTeam.errorGeneric" };
  const validated = validatePersonForm(input);
  if (!validated.ok || !validated.values) {
    return { ok: false, fieldErrors: validated.fieldErrors };
  }

  try {
    await updateEmployee(await createClient(), {
      employeeId: id.data,
      displayName: validated.values.displayName,
      siteIds: validated.values.siteIds,
      ...(validated.values.employeeCode
        ? { employeeCode: validated.values.employeeCode }
        : {}),
    });
  } catch (error) {
    return { ok: false, errorKey: mapPersonError(error) };
  }
  revalidateEmployee(id.data);
  return { ok: true };
}

/**
 * "Statuut wijzigen": the statute of the whole record (no history; counters
 * are indicative, ADR 013). The employee comes from the route (bound in the
 * page); the database decides who may (scope, roles, fresh MFA), audits the
 * change and refuses people who left.
 */
export async function setStatuteAction(
  employeeId: string,
  input: StatuteFormInput,
): Promise<EditEmployeeResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageTeam.errorGeneric" };
  const validated = validateStatuteForm(input);
  if (!validated.ok || !validated.values) {
    return { ok: false, fieldErrors: validated.fieldErrors };
  }

  try {
    await setEmployeeStatute(await createClient(), {
      employeeId: id.data,
      statute: validated.values.statute,
    });
  } catch (error) {
    return { ok: false, errorKey: mapPersonError(error) };
  }
  revalidateEmployee(id.data);
  // The employee's own hours page shows the counters that follow the statute.
  revalidatePath("/app/uren");
  return { ok: true };
}

/**
 * "Uitnodigen voor de app" (ADR 015): a login for a person who already clocks on
 * the kiosk, on the same record. The employee comes from the route (bound in the
 * page); only an e-mail address and (for owners and admins) a role are input. The
 * database checks the organization, who may, and that the person has no login and
 * no open invitation; the mail step is the one of the team page (a login the address
 * has elsewhere is neither shown nor needed).
 */
export async function inviteExistingEmployeeAction(
  employeeId: string,
  /** `returnQuery` of the page: the overview it was opened from. */
  back: Readonly<Record<string, string>>,
  input: InviteExistingFormInput,
): Promise<EditEmployeeResult> {
  const context = await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageTeam.errorGeneric" };
  const canInvitePrivilegedRoles =
    context.membership.role === "owner" || context.membership.role === "admin";
  const validated = validateInviteExistingForm(
    input,
    canInvitePrivilegedRoles,
    context.membership.role === "owner",
  );
  if (!validated.ok || !validated.values) {
    return { ok: false, fieldErrors: validated.fieldErrors };
  }

  try {
    await sendInviteToExisting(await createClient(), {
      employeeId: id.data,
      email: validated.values.email,
      role: validated.values.role,
    });
  } catch (error) {
    const errorKey = mapInviteError(error, context.membership.role);
    // The mail limit leaves the invitation open: show it on the person page and
    // in the list for a resend.
    if (errorKey === "manageTeam.errorMailLimit") revalidateEmployee(id.data);
    return { ok: false, errorKey };
  }
  revalidateEmployee(id.data);
  // Back on the person page with a confirmation (the sheet would be gone with the
  // refreshed page); the page now shows "Staat open". Said once per value
  // (`ArrivalNotice`), so a new one every time.
  redirect(
    returnHref(parseReturnPlace(back), id.data, {
      uitgenodigd: String(Date.now()),
    }) as Route,
    RedirectType.replace,
  );
}

/**
 * "Rol wijzigen" (ADR 014): the role of an active member, never owner. The
 * employee comes from the route (bound in the page); the database decides who
 * may (owner/admin hierarchy, never yourself, fresh MFA), seeds or deletes the
 * managed sites and audits it.
 */
export async function changeMemberRoleAction(
  employeeId: string,
  input: RoleFormInput,
): Promise<EditEmployeeResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageTeam.errorGeneric" };
  const validated = validateRoleForm(input);
  if (!validated.ok || !validated.values) {
    return { ok: false, fieldErrors: validated.fieldErrors };
  }

  try {
    await changeMemberRole(await createClient(), {
      employeeId: id.data,
      role: validated.values.role,
    });
  } catch (error) {
    return { ok: false, errorKey: mapMemberRoleError(error) };
  }
  revalidateEmployee(id.data);
  return { ok: true };
}

/**
 * "Beheert locaties": the sites an active manager manages. Owner/admin only
 * (the database decides, with fresh MFA); at least one active site.
 */
export async function setManagerSitesAction(
  employeeId: string,
  input: ManagerSitesFormInput,
): Promise<EditEmployeeResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageTeam.errorGeneric" };
  const validated = validateManagerSitesForm(input);
  if (!validated.ok || !validated.values) {
    return { ok: false, fieldErrors: validated.fieldErrors };
  }

  try {
    await setManagerSites(await createClient(), {
      employeeId: id.data,
      siteIds: validated.values.siteIds,
    });
  } catch (error) {
    return { ok: false, errorKey: mapMemberRoleError(error) };
  }
  revalidateEmployee(id.data);
  return { ok: true };
}

export interface EmploymentActionResult {
  readonly ok: boolean;
  readonly errorKey?: OffboardErrorKey;
}

function revalidateEmployee(id: string): void {
  revalidatePath(`/manage/medewerker/${id}`);
  revalidatePath("/manage/team");
}

/**
 * "Uit dienst": the last day (today or earlier), membership suspended, signed out
 * everywhere, deactivated. The database decides who may (scope, roles, fresh MFA)
 * and which last day is possible.
 */
export async function offboardEmployeeAction(
  employeeId: string,
  lastDay: string,
): Promise<EmploymentActionResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageEmployee.errorGeneric" };
  const leftAt = lastDaySchema.safeParse(lastDay);
  if (!leftAt.success) {
    return { ok: false, errorKey: "manageEmployee.errorLeftAtInvalid" };
  }
  try {
    await offboardEmployee(await createClient(), {
      employeeId: id.data,
      leftAt: leftAt.data,
    });
  } catch (error) {
    return { ok: false, errorKey: mapOffboardError(error) };
  }
  revalidateEmployee(id.data);
  return { ok: true };
}

/** "Terug in dienst": refused once the person has been anonymised. */
export async function reinstateEmployeeAction(
  employeeId: string,
): Promise<EmploymentActionResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageEmployee.errorGeneric" };
  try {
    await reinstateEmployee(await createClient(), { employeeId: id.data });
  } catch (error) {
    return { ok: false, errorKey: mapOffboardError(error) };
  }
  revalidateEmployee(id.data);
  return { ok: true };
}

/**
 * An employee's fields for one module (e.g. the interim agency). The module's
 * own schema checks the shape here; the database checks who may, that the
 * module is on and that the data stays small.
 */
export async function setModuleFieldsAction(
  employeeId: string,
  moduleId: string,
  values: Record<string, string>,
): Promise<ModuleFieldsResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success || !isModuleId(moduleId)) {
    return { ok: false, errorKey: "modules.fieldsError" };
  }
  const form = z.record(z.string(), z.string().max(500)).safeParse(values);
  if (!form.success) return { ok: false, errorKey: "modules.fieldsError" };
  const fields = fieldsFromForm(moduleById(moduleId), form.data);
  if (!fields.ok) return { ok: false, invalid: fields.invalid };

  try {
    await setEmployeeModuleData(await createClient(), {
      employeeId: id.data,
      module: moduleId,
      data: fields.data,
    });
  } catch (error) {
    return {
      ok: false,
      errorKey:
        error instanceof RpcError && error.message === "module_disabled"
          ? "modules.fieldsDisabled"
          : error instanceof RpcError && error.message === "not_authorized"
            ? "modules.fieldsLocked"
            : "modules.fieldsError",
    };
  }
  revalidatePath(`/manage/medewerker/${id.data}`);
  return { ok: true };
}

export interface ManagerCorrectResult {
  readonly ok: false;
  readonly errorKey: ManagerCorrectErrorKey;
}

/**
 * A manager corrects an employee's hours (ADR 010). The employee comes from
 * the route (bound in the page), the destination from a fixed list; the
 * database decides who may (scope, roles, fresh MFA) and appends the
 * correction. On success this redirects, so only a refusal returns.
 */
export async function managerCorrectAction(
  employeeId: string,
  /** `returnQuery` of the page: where to go back to, checked again below. */
  back: Readonly<Record<string, string>>,
  input: RequestCorrectionInput,
): Promise<ManagerCorrectResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  const proposal = id.success ? parseManagerCorrection(id.data, input) : null;
  if (!id.success || proposal === null) {
    return { ok: false, errorKey: "manageCorrection.errorInvalid" };
  }

  try {
    await managerCorrect(await createClient(), proposal);
  } catch (error) {
    return { ok: false, errorKey: mapManagerCorrectError(error) };
  }

  revalidatePath("/manage");
  revalidatePath("/manage/vragen");
  revalidatePath("/manage/week");
  revalidatePath(`/manage/medewerker/${id.data}`);
  // The employee's own pages (the paths are shared; the data is per person).
  revalidatePath("/app/uren");
  revalidatePath("/app/vragen");
  // Replaces the wizard: the browser's own back button never opens a finished form.
  redirect(
    correctionDoneHref(parseReturnPlace(back), id.data) as Route,
    RedirectType.replace,
  );
}
