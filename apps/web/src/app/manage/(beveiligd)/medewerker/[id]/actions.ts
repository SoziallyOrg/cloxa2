"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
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
import { correctionDoneHref, correctionReturn } from "@/lib/manage/correction-link";
import { parseManagerCorrection } from "@/lib/manage/correct-input";
import {
  mapManagerCorrectError,
  mapMemberRoleError,
  mapPersonError,
  type ManagerCorrectErrorKey,
} from "@/lib/manage/errors";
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
 * "Rol wijzigen" (ADR 014): the role of an active member, never owner. The
 * employee comes from the route (bound in the page); the database decides who
 * may (owner/admin hierarchy, never yourself, fresh MFA), seeds or deletes the
 * managed sites, signs the person out when rights drop, and audits it.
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
 * "Uit dienst": last day today, membership suspended, signed out everywhere,
 * deactivated. The database decides who may (scope, roles, fresh MFA).
 */
export async function offboardEmployeeAction(
  employeeId: string,
): Promise<EmploymentActionResult> {
  await requireManager();
  const id = employeeIdSchema.safeParse(employeeId);
  if (!id.success) return { ok: false, errorKey: "manageEmployee.errorGeneric" };
  try {
    await offboardEmployee(await createClient(), { employeeId: id.data });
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
  returnTo: string,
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
  revalidatePath(`/manage/medewerker/${id.data}`);
  // The employee's own pages (the paths are shared; the data is per person).
  revalidatePath("/app/uren");
  revalidatePath("/app/vragen");
  redirect(correctionDoneHref(correctionReturn(returnTo), id.data) as Route);
}
