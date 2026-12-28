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

/** Digits only, ignoring spaces people type or paste between groups. */
function parseDigits(raw: unknown, wanted: RegExp): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/\s+/g, "");
  return wanted.test(code) ? code : null;
}

/** The code from an authenticator app: always six digits. */
export function parseSixDigitCode(raw: unknown): string | null {
  return parseDigits(raw, /^\d{6}$/);
}

/** The longest code Supabase is set to e-mail (`docs/deploy.md` section 3). */
export const EMAIL_CODE_MAX = 8;

/**
 * The code from the e-mail: 6 to 8 digits, whatever Supabase is set to send. Only
 * Supabase knows the length, so it can change there without a release here.
 */
export function parseEmailCode(raw: unknown): string | null {
  return parseDigits(raw, /^\d{6,8}$/);
}
