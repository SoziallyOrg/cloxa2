# 012: Staff without a login, sites, invitations

**Status:** accepted · 2026-12-03

**Context.** Staff without e-mail, edits and re-invites of existing logins were missing.

**Decision.** `private.*` SECURITY DEFINER RPCs behind `rpc_*`, fresh MFA, audited,
scope of `rpc_set_employee_pin`. `rpc_create_staff`: login-less, 1+ active sites, then
the PIN. `rpc_update_employee`: name, code, sites; not after leaving; not off a site
where the person is clocked in; a pending manager invitation counts as manager. Sites:
owner/admin rename and (de)activate, never delete; not the last active one, not with
someone clocked in. Per actor per hour: 60 invitations, resends, staff, edits.
`email_exists`: `rpc_invited_auth_user_id` (service_role, no e-mail input), link, the
invitation mail; one neutral success text, so the UI never says whether a login exists.
A login that already works somewhere is never joined silently: no auto-accept, the
invitee accepts or declines in the chooser, and sign-out everywhere refuses people who
have not accepted (sessions belong to the login). A waiting invitation never blocks the
current organization (P22): /start ignores it, /app and /manage show one notice that
links to the chooser. Sign-out everywhere asks first and says it ends every session.
`pnpm ops reset-mfa`: factors, sessions and audit rows in one transaction.

**Changed 2026-12-28.** Supabase's own invite link died after 10 minutes and left a
login that could never get a code. Logins are now created confirmed, without a password;
the address is proven by the first code used. New and existing logins get the same mail.
It does not name the employer: the only per-mail value is the redirect, which anyone
with the publishable key can set, and a name stored on the login would outlive the
invitation.

**Open.** Tokens live 1 hour. (Role edits: ADR 014.)
