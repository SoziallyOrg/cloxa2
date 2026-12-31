/**
 * Pure decision for "is this privileged session still alive?" (P45).
 *
 * The JWT of a manager keeps verifying for up to an hour after their sessions were
 * revoked (sign out everywhere, MFA reset), but the database no longer treats them as
 * privileged (`private.has_fresh_mfa` checks the session row). Left alone, /manage
 * would show an empty team. So the server asks the database once per request and, when
 * the answer is "no" for someone who passed the aal2 gate, signs them out with a notice.
 */

/** Where the server sends a manager whose session was ended elsewhere. */
export const SIGNED_OUT_PATH = "/auth/afgemeld";

/** The login page with the calm "Je bent afgemeld" notice. */
export const SIGNED_OUT_LOGIN_PATH = "/login?melding=afgemeld";

export interface SessionCheckInput {
  aal: unknown;
  /**
   * The database answer for the current organization; null when it could not be
   * asked (a failed call must not sign people out: the database still denies data).
   */
  privileged: boolean | null;
}

export function decideSessionCheck({
  aal,
  privileged,
}: SessionCheckInput): "ok" | "sign_out" {
  return aal === "aal2" && privileged === false ? "sign_out" : "ok";
}
