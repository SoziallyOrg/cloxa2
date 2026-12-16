/**
 * Pure validation for "Medewerker uitnodigen". Mirrors `inviteMemberInput`
 * (`@cloxa/db`) field-for-field so the form fails early with the same
 * rules the RPC enforces, but stays a plain object here (no organization id
 * yet — the server action adds it from the caller's own membership).
 */
import { z } from "zod";

export const inviteFormSchema = z.strictObject({
  displayName: z.string().trim().min(1, "required").max(200),
  email: z.string().trim().toLowerCase().pipe(z.email()),
  employeeCode: z
    .string()
    .trim()
    .max(64)
    .optional()
    .transform((value) => (value ? value : undefined)),
  statute: z.enum(["bediende", "arbeider", "student", "flexi", "interim", "other"]),
  role: z.enum(["employee", "manager", "admin"]),
  siteIds: z.array(z.uuid()).min(1, "required"),
});

export type InviteFormInput = z.input<typeof inviteFormSchema>;
export type InviteFormValues = z.output<typeof inviteFormSchema>;

export interface InviteFormResult {
  readonly ok: boolean;
  readonly values: InviteFormValues | null;
  /** Field name -> first issue code, for inline errors. */
  readonly fieldErrors: Readonly<Record<string, string>>;
}

/**
 * Owners and admins may invite `manager`, only the owner `admin` (ADR 014); a
 * manager's choice is restricted to `employee` here too, but the database has the
 * final word.
 */
export function validateInviteForm(
  input: InviteFormInput,
  canInvitePrivilegedRoles: boolean,
  canInviteAdmins = false,
): InviteFormResult {
  const parsed = inviteFormSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === "string" && !(field in fieldErrors)) {
        fieldErrors[field] = issue.code === "invalid_type" ? "required" : issue.code;
      }
    }
    return { ok: false, values: null, fieldErrors };
  }

  if (
    (!canInvitePrivilegedRoles && parsed.data.role !== "employee") ||
    (!canInviteAdmins && parsed.data.role === "admin")
  ) {
    return {
      ok: false,
      values: null,
      fieldErrors: { role: "role_not_allowed" },
    };
  }

  return { ok: true, values: parsed.data, fieldErrors: {} };
}

/**
 * "Uitnodigen voor de app" for a person who already exists: only an e-mail address
 * (and, for owners and admins, a role). Name, code, statute and sites stay those of
 * the record, so they are not part of this form at all.
 */
export const inviteExistingFormSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  role: z.enum(["employee", "manager", "admin"]).default("employee"),
});

export type InviteExistingFormInput = z.input<typeof inviteExistingFormSchema>;
export type InviteExistingFormValues = z.output<typeof inviteExistingFormSchema>;

export interface InviteExistingFormResult {
  readonly ok: boolean;
  readonly values: InviteExistingFormValues | null;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function validateInviteExistingForm(
  input: InviteExistingFormInput,
  canInvitePrivilegedRoles: boolean,
  canInviteAdmins = false,
): InviteExistingFormResult {
  const parsed = inviteExistingFormSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === "string" && !(field in fieldErrors)) {
        fieldErrors[field] = issue.code === "invalid_type" ? "required" : issue.code;
      }
    }
    return { ok: false, values: null, fieldErrors };
  }
  if (
    (!canInvitePrivilegedRoles && parsed.data.role !== "employee") ||
    (!canInviteAdmins && parsed.data.role === "admin")
  ) {
    return { ok: false, values: null, fieldErrors: { role: "role_not_allowed" } };
  }
  return { ok: true, values: parsed.data, fieldErrors: {} };
}
