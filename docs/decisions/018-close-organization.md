# 018: Close an organization at the end of service

**Status:** accepted · 2026-12-11

**Context.** The DPA promises return of data at the end of service; nothing could stop a
customer, let the owner export, and anonymise afterwards.

**Decision.** `pnpm ops close-org <id> --name "<exact name>" --confirm` (service_role
via `rpc_admin_close_organization`; the private function has no grants), one
transaction: revokes kiosks, suspends all memberships except active owners/admins,
closes open invitations, signs out logins with no other active membership, sets
`organizations.closed_at/closed_by`, one audit row (`organization.closed`, counts).
Owners/admins keep read + export for 30 days; then P37 anonymises
(`private.closed_organizations_past_grace`). Deletion: by hand.

**Enforcement.** A before-row trigger on every tenant table refuses writes for a closed
organization (`55000 organization_closed`), future RPCs too; `audit_log` and `exports`
stay writable. Employees keep their self-export; retention skips closed organizations.
P37 replaces the guard function with a row-based bypass, never a GUC. No undo; unsynced
offline events are lost. Deleting an auth user with a membership in a closed
organization fails: intended, erase the organization first (runbook).
