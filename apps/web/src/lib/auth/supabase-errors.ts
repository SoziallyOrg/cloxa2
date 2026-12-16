/**
 * Supabase Auth error helpers. Pure: they read only `code` and `status`, never
 * the message (it can carry the address).
 */

interface AuthErrorLike {
  readonly code?: unknown;
  readonly status?: unknown;
}

const RATE_LIMIT_CODES: readonly string[] = [
  "over_request_rate_limit",
  "over_email_send_rate_limit",
  "over_sms_send_rate_limit",
];

/** Supabase refused because of its own rate limit (HTTP 429 or a rate-limit code). */
export function isAuthRateLimited(error: AuthErrorLike | null | undefined): boolean {
  if (!error) return false;
  return (
    error.status === 429 ||
    (typeof error.code === "string" && RATE_LIMIT_CODES.includes(error.code))
  );
}

/** What may go into a log line: the error code, else the HTTP status, else "unknown". */
export function authErrorCode(error: AuthErrorLike | null | undefined): string {
  if (typeof error?.code === "string" && error.code !== "") return error.code;
  if (typeof error?.status === "number") return String(error.status);
  return "unknown";
}

/** Supabase stopped sending mail for now (its hourly mail limit). */
export function isEmailSendRateLimited(
  error: AuthErrorLike | null | undefined,
): boolean {
  return error?.code === "over_email_send_rate_limit";
}
