# 018: Close an organization at the end of service
**Status:** accepted · 2026-12-11

**Context.** The DPA promises return of data at the end of service; nothing could stop a
customer, let the owner export, and anonymise afterwards.

**Decision.** `pnpm ops close-org <id> --name "<exact name>" --confirm` (service_role
via `rpc_admin_close_organization`; the private function has no grants), one
transaction: closes open invitations, suspends all memberships except active
owners/admins, signs out logins with no other active membership, revokes kiosks and
pairing codes, sets `organizations.closed_at/closed_by`, one audit row
(`organization.closed`, counts). Owners/admins keep read + export for 30 days; then P37
anonymises (`private.closed_organizations_past_grace`; it must also suspend them).
Deletion: by hand.

**Enforcement.** A before-row trigger on every tenant table refuses writes for a closed
organization (`55000 organization_closed`), owners/admins included and future RPCs too.
`audit_log` and `exports` stay writable (exporting is the point). No clock, kiosk or
correction function is redefined. P37 lets its job through by replacing the guard
function with a row-based check, never a GUC. No undo command; unsynced offline events
are lost; a clock write racing the closing transaction may still land just before it.
