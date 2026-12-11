# Security

Short index for developers, the pentest and the operator. The rules live in the code,
the migrations and the ADRs linked below; this page says where.

## Invariants

- **Tenancy.** RLS on every table, scoped by `organization_id`. Every table has a pgTAP
  cross-tenant denial test (`supabase/tests`).
- **Writes.** Clients read through RLS. Writes go only through `private.*` SECURITY
  DEFINER functions with `set search_path = ''`, called via `public.rpc_*`. Identity
  comes from `auth.uid()` and membership rows, never from client input or user metadata.
- **MFA.** Managers, admins and owners need AAL2 (TOTP or passkey), checked in the
  database (`private.has_fresh_mfa`,
  `supabase/migrations/20260928120100_access_helpers.sql`), not only in the UI.
- **Append-only records.** `clock_events` and `audit_log` reject UPDATE, DELETE and
  TRUNCATE and are hash-chained per organization. Corrections append. The chains
  **detect** changes; they do not prevent them. Someone with database owner rights can
  still change rows, which the next verification then reports
  ([runbooks/integrity.md](runbooks/integrity.md)).
- **Time.** The server clock is authoritative; client time is stored only as
  `client_captured_at`.
- **Keys.** The secret (service-role) key stays on the server. The app uses it only for
  narrow `service_role` RPCs (auth limiter, invitation lookup, pilot requests; see
  `createServiceClient` in `apps/web/src/lib/supabase/server.ts`), never to read a
  user's records; the operator CLI (`pnpm ops`) uses it on the operator's machine. No
  PII or tokens in logs, URLs or analytics.
- **Headers.** Nonce CSP, HSTS and `frame-ancestors 'none'` are set centrally
  (`apps/web/src/lib/security/headers.ts`, `apps/web/src/proxy.ts`). Pages do not weaken
  them.
- **Privacy.** No biometrics. Location at most one point at clock-in/out, only when the
  organization turns it on. Records kept at least 5 years, then anonymised; employees
  can always see their own records.

## Decisions

- [002 Sessions and login](decisions/002-sessions-and-login.md)
- [003 Auth rate limits](decisions/003-auth-rate-limits.md)
- [004 Signed exports](decisions/004-exports.md)
- [005 Kiosk](decisions/005-kiosk.md)
- [006 Offline clocking](decisions/006-offline-clocking.md)
- [007 GDPR retention](decisions/007-gdpr-retention.md)
- [011 Correction history in the signed export](decisions/011-export-correction-history.md)
- [012 Staff without a login, sites, invitations](decisions/012-staff-sites-invites.md)

## Runbooks (operator, Dutch)

- [incident-response.md](incident-response.md): security incident or data breach,
  secrets to rotate, customer notice (within 48 hours of discovery), breach register.
- [runbooks/restore.md](runbooks/restore.md): restoring a Supabase backup and the checks
  afterwards.
- [runbooks/integrity.md](runbooks/integrity.md): a broken hash chain or a failed export
  check.
- [`supabase/snippets/verify_all_chains.sql`](../supabase/snippets/verify_all_chains.sql):
  read-only check of both chains for every organization (run as `postgres`).
- Deploy, MFA reset and logs: [deploy.md](deploy.md).

## Known limits

- An access token stays valid until it expires (at most 1 hour) after sign-out
  everywhere or an MFA reset, but only for an employee's own records: privileged access
  (manager/admin/owner) ends at once, because `private.has_fresh_mfa` also checks that
  the token's session still exists. Refresh tokens and sessions end at once.
- An export signature means only "Cloxa's server built this file for this user"
  ([ADR 004](decisions/004-exports.md)).
- Backups are Supabase's daily backups only (no PITR, no second copy). A restore can
  lose up to a day of records ([runbooks/restore.md](runbooks/restore.md)).
