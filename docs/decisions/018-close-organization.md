# 018: Close an organization at the end of service

**Status:** accepted · 2026-12-11

**Context.** The DPA promises return of data at the end of service; nothing could stop a
customer, let the owner export, and then remove their data.

**Decision.** `pnpm ops close-org` (service_role) closes the organization in one
transaction: kiosks revoked, memberships suspended except active owners/admins,
`closed_at` set. Owners/admins read and export for 30 days. Then, automatically
(pg_cron, one subtransaction per organization): `cloxa-anonymise-closed` removes names,
texts, exports and logins without another membership (facts stay as UUID rows, chains
verify); one year after closing `cloxa-purge-closed` deletes every row and leaves a
tombstone (id and dates, no name). Earlier deletion: by hand, with the same functions.
Detail and failure handling: `docs/runbooks/close-organization.md`.

**Enforcement.** A before-row trigger on every tenant table refuses writes for a closed
organization. The two jobs pass it only through a row in `private.anonymisation_bypass`
/ `private.purge_bypass` with `xact_id = pg_current_xact_id()`, written and removed
inside their own transaction: no grants, invisible to other sessions, no setting to
flip. The purge row opens DELETE only, never UPDATE. The integrity check reports jobs
more than 3 days overdue.
