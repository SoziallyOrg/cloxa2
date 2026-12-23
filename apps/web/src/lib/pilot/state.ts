/**
 * What the pilot form and its action pass back and forth. Apart from ./form,
 * so the browser does not load the validation (zod) that only the server runs.
 */

/** Names of the request form's inputs. `HONEYPOT_FIELD` is the trap for bots. */
export const PILOT_FIELDS = [
  "company",
  "vat",
  "name",
  "email",
  "phone",
  "employees",
  "sector",
  "message",
] as const;
export type PilotField = (typeof PILOT_FIELDS)[number];
export const CONSENT_FIELD = "consent";
export const HONEYPOT_FIELD = "website";

export type PilotValues = Record<PilotField, string>;
export type PilotFieldErrors = Partial<
  Record<PilotField | typeof CONSENT_FIELD, string>
>;

/** What the form shows after a submit: it keeps what people typed, since React resets forms. */
export interface PilotFormState {
  error: string | null;
  fieldErrors: PilotFieldErrors;
  values: PilotValues;
}

export const EMPTY_VALUES: PilotValues = {
  company: "",
  vat: "",
  name: "",
  email: "",
  phone: "",
  employees: "",
  sector: "",
  message: "",
};

export const INITIAL_PILOT_STATE: PilotFormState = {
  error: null,
  fieldErrors: {},
  values: EMPTY_VALUES,
};
