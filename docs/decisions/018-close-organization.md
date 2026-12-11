# 018: Close an organization at the end of service

**Status:** accepted · 2026-12-11

**Context.** The DPA promises return of data at the end of service; nothing could stop a
customer, let the owner export, and anonymise afterwards.

**Decision.** `pnpm ops close-org <id> --name "<exact name>" --confirm` (service_role
via `rpc_admin_close_organization`; the private function has no grants), one
transaction: revokes kiosks, suspends all memberships except active owners/admins,
closes open invitations, signs out logins with no other active membership, sets
`organizations.closed_at/closed_by`, one audit row (`organization.closed`, counts).
Owners/admins keep read + export for 30 days; then the nightly job anonymises
(`private.closed_organizations_past_grace`). Deletion: by hand, on explicit request.

**Enforcement.** A before-row trigger on every tenant table refuses writes for a closed
organization (`55000 organization_closed`), future RPCs too; `audit_log` and `exports`
stay writable. Employees keep their self-export; retention skips closed organizations.
The anonymise job passes the guard through a row-based bypass, never a GUC (below). No
undo; unsynced offline events are lost. Deleting an auth user with a membership in a
closed organization fails: intended, erase the organization first (runbook).

## Anonymising (P37)

30 days after closing, pg_cron `cloxa-anonymise-closed` (01:45 UTC, 10 organizations a
night, one subtransaction each) runs `private.anonymise_organization`. Gone: all names,
codes, PIN hashes, invitation e-mails, correction texts, module data, signed exports,
the pilot request, every membership and every login with no other membership;
owners/admins lose access too. Stays: clock events, audit log, schedules as UUID rows
(chains verify; one counts-only audit row). That is "kept >= 5 years, then anonymised":
de-identified, pseudonymous rather than anonymous (clock-in points are hashed and stay).
Erasure remains manual.

The P36 guard is bypassed by a row in `private.anonymisation_bypass` whose `xact_id`
equals `pg_current_xact_id()`, written and removed inside the job. A client cannot do
that: no grants, other sessions never see the row, a row of another transaction never
matches, no setting to flip. The identity scrub of `anonymise_employee` is shared
(`_scrub_employee_identity`); retention keeps its 5-year floor.
