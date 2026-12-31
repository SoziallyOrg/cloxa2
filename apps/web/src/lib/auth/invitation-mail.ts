/**
 * Marks a login mail as an invitation: sent as `emailRedirectTo`, read by
 * `supabase/templates/magic_link.html` (and the subject) as `.RedirectTo`. Never
 * opened by anyone. It must be on Supabase's list of redirect URLs; without that the
 * person simply gets the normal login mail.
 *
 * A fixed value on purpose: whoever has the publishable key can ask for a mail with
 * another redirect, so nothing from it (like a company name) may be shown in the mail.
 *
 * No imports: `scripts/ops.ts` (plain Node) uses it too.
 */
export const INVITATION_REDIRECT = "cloxa://uitnodiging";

/**
 * The options of `signInWithOtp` for someone who was just invited. The button in that
 * mail works for 10 minutes; after that the person asks for a code on the login page.
 */
export const INVITATION_MAIL_OPTIONS = {
  shouldCreateUser: false,
  emailRedirectTo: INVITATION_REDIRECT,
} as const;
