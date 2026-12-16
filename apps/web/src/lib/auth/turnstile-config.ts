/**
 * Cloudflare Turnstile is on only when both keys are set (never locally or in
 * e2e). Pure, so `proxy.ts` (the CSP) and the server env agree on it.
 */
export function turnstileEnabled(keys: {
  siteKey: string | undefined;
  secretKey: string | undefined;
}): boolean {
  return Boolean(keys.siteKey?.trim() && keys.secretKey?.trim());
}

/** The only page with a Turnstile widget: the public pilot request form. */
export const TURNSTILE_PAGE = "/aanvragen";

/** Whether the CSP of this page may allow Cloudflare's script and iframe. */
export function turnstileAllowedOn(pathname: string): boolean {
  return pathname === TURNSTILE_PAGE;
}
