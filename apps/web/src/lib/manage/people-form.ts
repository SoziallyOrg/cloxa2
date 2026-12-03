/**
 * Pure validation for "Medewerker zonder e-mail toevoegen" and "Gegevens
 * wijzigen". Mirrors `createStaffInput` / `updateEmployeeInput` (`@cloxa/db`)
 * so the form fails early with the rules the RPCs enforce; the database has
 * the last word (scope, roles, sites). The organization and employee ids come
 * from the server, never from the form.
 */
import { z } from "zod";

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

export const staffFormSchema = z.strictObject(person);
export const employeeFormSchema = z.strictObject(person);

export type PersonFormInput = z.input<typeof staffFormSchema>;
export type PersonFormValues = z.output<typeof staffFormSchema>;

export interface PersonFormResult {
  readonly ok: boolean;
  readonly values: PersonFormValues | null;
  /** Field name -> first issue code, for inline errors. */
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function validatePersonForm(input: unknown): PersonFormResult {
  const parsed = staffFormSchema.safeParse(input);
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
