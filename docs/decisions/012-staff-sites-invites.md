# 012: Staff without a login, sites, invitations

**Status:** accepted · 2026-12-03

**Context.** Staff only joined by invitation, people and sites could not be edited, and
re-inviting an existing login failed (`email_exists`).

**Decision.** `private.*` SECURITY DEFINER RPCs behind `rpc_*`, fresh MFA, audited,
scope of `rpc_set_employee_pin`. `rpc_create_staff`: login-less person on 1+ active
sites, then the kiosk PIN. `rpc_update_employee`: name, code, sites (no role or
statute); not after leaving; not off a site where the person is clocked in.
`rpc_create_site`/`rpc_update_site` (owner/admin): rename, (de)activate, never delete;
not the last active site, not with someone clocked in; assignments and kiosks stay. 50
sites max; 60 staff or resends per actor per hour. `rpc_resend_invitation`: renews 7
days, once a minute. `email_exists`: `rpc_invited_auth_user_id(invitation)`
(service_role, no e-mail input), link, then the login mail (`signInWithOtp`).
`pnpm ops reset-mfa`: factors removed via the admin API, sessions ended and audited per
organization by `rpc_admin_record_mfa_reset`.

**Open.** The mail for an existing login is the generic code mail. No role edits yet.
