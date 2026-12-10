/** Result of a form's server action, shown by its client form. */
export interface FormState {
  error: string | null;
}

export const INITIAL_FORM_STATE: FormState = { error: null };

export interface TotpEnrolment {
  factorId: string;
  /** SVG data URI from Supabase (allowed by `img-src data:`). */
  qrCode: string;
  secret: string;
  /** `otpauth://totp/...` link that opens an authenticator app on this device, or null if Supabase sent something else. */
  uri: string | null;
}

export interface EnrolState extends FormState {
  enrolment: TotpEnrolment | null;
}

export const INITIAL_ENROL_STATE: EnrolState = { error: null, enrolment: null };

/** `ABCDEFGHIJ` → `ABCD EFGH IJ`, easier to type over by hand. */
export function groupSecret(secret: string): string {
  return (
    secret
      .replace(/\s+/g, "")
      .match(/.{1,4}/g)
      ?.join(" ") ?? ""
  );
}

/**
 * Only an `otpauth://totp/` link may become an `href`: anything else (a
 * changed upstream format, a `javascript:` URL) is dropped and the QR code
 * and manual key remain.
 */
export function otpauthUri(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  if (!raw.startsWith("otpauth://totp/")) return null;
  return /[\s<>"']/.test(raw) ? null : raw;
}

/** Six digits, ignoring spaces people type or paste between groups. */
export function parseSixDigitCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/\s+/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}
