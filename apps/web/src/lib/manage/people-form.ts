/**
 * Pure validation for "Medewerker zonder e-mail toevoegen", "Gegevens
 * wijzigen", "Statuut wijzigen", "Rol wijzigen" and "Beheert locaties". Mirrors `createStaffInput` /
 * `updateEmployeeInput` / `setEmployeeStatuteInput` (`@cloxa/db`) so the form
 * fails early with the rules the RPCs enforce; the database has the last word
 * (scope, roles, sites). The organization and employee ids come from the
 * server, never from the form.
 */
import { z } from "zod";

import { assignableRoles, statuteValues } from "@cloxa/db";

const person = {
  displayName: z.string().trim().min(1, "required").max(200),
  employeeCode: z
    .string()
    .trim()
    .max(64)
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** Someone who clocks needs a place to do it: at least one site, never twice. */
  siteIds: z
    .array(z.uuid())
    .min(1, "required")
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, "duplicate"),
};

const statute = z.enum(statuteValues);

export const staffFormSchema = z.strictObject({ ...person, statute });
export const employeeFormSchema = z.strictObject(person);
export const statuteFormSchema = z.strictObject({ statute });
export const roleFormSchema = z.strictObject({ role: z.enum(assignableRoles) });
/** A manager manages at least one site, never twice the same. */
export const managerSitesFormSchema = z.strictObject({
  siteIds: person.siteIds,
});

export type StaffFormInput = z.input<typeof staffFormSchema>;
export type StaffFormValues = z.output<typeof staffFormSchema>;
export type PersonFormInput = z.input<typeof employeeFormSchema>;
export type PersonFormValues = z.output<typeof employeeFormSchema>;
export type StatuteFormInput = z.input<typeof statuteFormSchema>;
export type StatuteFormValues = z.output<typeof statuteFormSchema>;
export type RoleFormInput = z.input<typeof roleFormSchema>;
export type RoleFormValues = z.output<typeof roleFormSchema>;
export type ManagerSitesFormInput = z.input<typeof managerSitesFormSchema>;
export type ManagerSitesFormValues = z.output<typeof managerSitesFormSchema>;

export interface FormResult<T> {
  readonly ok: boolean;
  readonly values: T | null;
  /** Field name -> first issue code, for inline errors. */
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export type PersonFormResult = FormResult<PersonFormValues>;

function validate<S extends z.ZodType>(
  schema: S,
  input: unknown,
): FormResult<z.output<S>> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, values: parsed.data, fieldErrors: {} };

  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !(field in fieldErrors)) {
      fieldErrors[field] = issue.code === "invalid_type" ? "required" : issue.code;
    }
  }
  return { ok: false, values: null, fieldErrors };
}

/** "Gegevens wijzigen": name, code and sites. */
export function validatePersonForm(input: unknown): PersonFormResult {
  return validate(employeeFormSchema, input);
}

/** "Medewerker zonder e-mail toevoegen": the same plus the statute. */
export function validateStaffForm(input: unknown): FormResult<StaffFormValues> {
  return validate(staffFormSchema, input);
}

/** "Statuut wijzigen". */
export function validateStatuteForm(input: unknown): FormResult<StatuteFormValues> {
  return validate(statuteFormSchema, input);
}

/** "Rol wijzigen": never owner. */
export function validateRoleForm(input: unknown): FormResult<RoleFormValues> {
  return validate(roleFormSchema, input);
}

/** "Beheert locaties". */
export function validateManagerSitesForm(
  input: unknown,
): FormResult<ManagerSitesFormValues> {
  return validate(managerSitesFormSchema, input);
}
