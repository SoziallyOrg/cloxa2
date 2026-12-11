# 018: Close an organization at the end of service

**Status:** accepted · 2026-12-11

**Context.** The DPA promises return of data at the end of service; nothing could stop a
customer, let the owner export, and anonymise afterwards.

**Decision.** `pnpm ops close-org <id> --name "<exact name>" --confirm` (service_role,
`rpc_admin_close_organization`), one transaction: revokes kiosks, suspends all
memberships except active owners/admins, closes open invitations, signs out logins with
no other active membership, sets `organizations.closed_at`, one audit row. Owners/admins
keep read + export for 30 days. Then pg_cron `cloxa-anonymise-closed` (01:45 UTC, 10
organizations a night, one subtransaction each) runs `private.anonymise_organization`:
names, texts, PIN hashes, exports and logins without another membership go,
owners/admins lose access too; clock events, audit log and schedules stay as UUID rows
(chains verify; one counts-only audit row). That is de-identified and pseudonymous, not
anonymous. Deletion: by hand, on request. Detail: `docs/runbooks/close-organization.md`.

**Enforcement.** A before-row trigger on every tenant table refuses writes for a closed
organization (`55000 organization_closed`); `audit_log` and `exports` stay writable. The
anonymise job passes it only through a row in `private.anonymisation_bypass` with
`xact_id = pg_current_xact_id()`, written and removed inside its own transaction: no
grants, invisible to other sessions, no setting to flip. No undo; unsynced offline
events are lost.
