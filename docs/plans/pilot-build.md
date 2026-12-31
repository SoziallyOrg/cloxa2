# Pilot build plan (2026-12-10)

Source: audit of 2026-12-10 (109 verified findings: 5 high, 43 medium, 61 low), grouped
into work packages. Web first (owner): phone-only packages P06, P14, P40 postponed.
Binding decisions: owner answers in STATUS.md. Branch: `pilot/integration` (worktree
F:/cx-pilot); packages on `pkg/<id>`.

## Packages (dependencies in brackets)

- P01-ci-db-lint: Fix CI db-lint failure on v_changed (new migration) (DB)
- P02-action-call-hardening: Never leave a form spinning: one callAction helper for
  every client action call
- P03-time-logic-quickfixes: Split-schedule open-shift end and 60-day correction default
- P04-site-switch: Let multi-site employees change their clocking site (server-enforced,
  only while off)
- P05-clock-transport-resilience: Live clock press survives deploys, iPhone network
  drops, 502s and lie-fi [P04-site-switch]
- P07-employee-statute: Set statute for staff without a login and change statute later
  (audited) [P02-action-call-hardening] (DB)
- P08-deploy-pipeline: Deploy workflow: stable action IDs, gating, GHCR login, compose
  sync, concurrency
- P09-runtime-config: Fail fast on bad env, hold requests during swaps, bounded logs, HQ
  reachability
- P10-deploy-docs: docs/deploy.md: hosted Supabase settings, GHCR, cron checks,
  migrations rule, devices [P08-deploy-pipeline, P09-runtime-config]
- P11-security-runbooks: docs/security.md, incident response, restore and integrity
  runbooks
- P12-auth-delivery-ops-alerts: Turnstile only on the pilot form, mail-limit errors
  mapped, ops and integrity failures reported to HQ
- P13-kiosk-client-resilience: Kiosk survives deploys, slow networks and outages; fresh
  key per PIN session
- P15-vandaag-review-perf: Vandaag: flag long closed shifts, cheaper refreshes
- P16-schedule-editor: Rooster editor: respect planned future versions, warn on
  backdating, block overnight overlaps, keep exceptions [P02-action-call-hardening]
- P17-requests-dedupe-origin: Show pending employee requests in the wizard; show who
  decided; clearer stale copy [P02-action-call-hardening]
- P18-team-onboarding-ux: Invite form site picker, role hint, email error; flag staff
  who cannot clock [P02-action-call-hardening]
- P19-member-roles-sites: Change a member's role and a manager's sites (owner/admin,
  fresh MFA, audited) [P07-employee-statute] (DB)
- P20-invite-existing: Give an existing kiosk-only employee a login on the same record
  [P19-member-roles-sites, P18-team-onboarding-ux, P12-auth-delivery-ops-alerts] (DB)
- P21-offboarding-leavers: Offboarding: no open shifts, no cross-org sign-out, leavers
  keep their self-export [P20-invite-existing, P02-action-call-hardening] (DB)
- P22-multi-org-nav: Pending invitations never trap; show and switch the current
  organization [P05-clock-transport-resilience, P15-vandaag-review-perf,
  P21-offboarding-leavers]
- P23-nav-a11y-answers: Navigation a11y, readable labels for seniors, and 'new answer'
  markers [P22-multi-org-nav]
- P24-forgotten-clockout: Forgotten clock-out: 'stop now, then send the real end time'
  flow; Stop confirm [P02-action-call-hardening, P04-site-switch,
  P05-clock-transport-resilience]
- P25-offline-skew-adjust: Late offline clock events become a record plus an adjust
  request, not a blocking 'add' (DB)
- P26-clock-rate-limit: Rate-limit employee live clocking and correction churn
  [P25-offline-skew-adjust, P05-clock-transport-resilience] (DB)
- P27-kiosk-admin: Kiosk admin: lift a pause, forgive typos after a correct PIN,
  inactive-site state, new-code warning [P02-action-call-hardening, P20-invite-existing]
  (DB)
- P28-schedule-for-left-at: No planned hours after an employee's leave date (DB)
- P29-day-off: 'Vrij vandaag' and 'Deze dag aanpassen' via schedule exceptions (no
  reason stored) [P16-schedule-editor, P15-vandaag-review-perf, P30-week-view]
- P30-week-view: Team week view and person-page paging with origin labels
  [P21-offboarding-leavers, P23-nav-a11y-answers, P17-requests-dedupe-origin]
- P31-export-site-filter: Site-filtered exports don't show false absences for multi-site
  staff
- P32-exports-ux: Exports page: one obvious download; plain self-export labels; employer
  in the filename
- P33-db-hygiene: Hourly purge of anti-abuse hashes and time indexes on clock_events
  (DB)
- P34-integrity-checks: Nightly hash-chain verification, golden vectors, and a
  deploy-time check [P08-deploy-pipeline] (DB)
- P35-operator-admin: Operator CLI: forget a pilot request, fix the org name at
  activation; slimmer operator mail [P12-auth-delivery-ops-alerts] (DB)
- P36-close-org: Close an organization at end of service (suspend, revoke, block)
  [P35-operator-admin, P21-offboarding-leavers] (DB)
- P37-anonymise-org: Anonymise a closed organization after the grace period
  [P36-close-org] (DB)
- P38-legal-texts: Legal texts: status switch, accurate data categories/retention,
  end-of-service wording
- P39-employee-privacy-info: Privacy links for staff, an employee-notice template, DPIA
  input [P12-auth-delivery-ops-alerts, P22-multi-org-nav, P38-legal-texts]
- P41-mfa-help: MFA: 'open in authenticator app' link and lost-phone help
- P42-copy-terminology: One word per concept, and no overclaiming in the integrity copy
- P43-e2e-onboarding: E2E specs for the 2026-12-03 onboarding batch
  [P07-employee-statute, P18-team-onboarding-ux]
- P44-test-gaps: Tests for the module fact loader, the employee self-export and two-org
  routing in the DB [P32-exports-ux]
- P45-privileged-session-check: Privileged access ends when the session is revoked
  [P01-ci-db-lint, P07-employee-statute, P19-member-roles-sites, P20-invite-existing,
  P21-offboarding-leavers, P25-offline-skew-adjust, P26-clock-rate-limit,
  P27-kiosk-admin, P28-schedule-for-left-at, P33-db-hygiene, P34-integrity-checks,
  P35-operator-admin, P36-close-org, P37-anonymise-org] (DB)
- P46-architecture-docs-sync: Sync docs/architecture.md with the pilot batch
  [P07-employee-statute, P19-member-roles-sites, P20-invite-existing,
  P21-offboarding-leavers, P25-offline-skew-adjust, P34-integrity-checks, P36-close-org,
  P37-anonymise-org, P45-privileged-session-check]
- P00-test-fixes: Fix the two failing baseline tests
- P47-correction-notice: Employees see manager changes to their hours and can say 'Klopt
  niet' [P17-requests-dedupe-origin, P23-nav-a11y-answers]
- P48-leaver-grace: 30-day grace window to correct a leaver's hours
  [P21-offboarding-leavers] (DB)

## Deferred (not for the pilot)

- Organization rename inside the app (finding 'organization name cannot be corrected',
  in-app part): `pnpm ops activate --name` (P35) covers the activation typo, which is
  the pilot case.
- Backup second authenticator and an owner in-app MFA reset (finding 'lost
  authenticator', parts 2-3): the enrolment race guard (mustUndoNewTotpFactor) needs a
  redesign and a security review. Help text ships in P41, and `pnpm ops reset-mfa`
  covers recovery.
- Renaming the Supabase publishable key to server-only (finding 'publishable key
  documented as public'): Supabase treats this key as public anyway. The real fix is the
  hosted limits plus the config.toml captcha comment (P10).
- `pnpm ops health` and a service-role ops-health RPC (findings 'retention job silently
  unscheduled' and 'backup/restore' ops-health part): documented SQL checks in P10/P11
  are enough for 1-2 orgs.
- Export-key rotate CLI helper (finding 'export-signing key rotation'): a docs procedure
  (P10) plus the unknown_key distinction (P12) remove most of the risk.
- Batch RPC private.schedule_for_many (Vandaag performance finding): batching at 20
  (P15) is enough at pilot size and avoids a new SECURITY DEFINER read.
- Set-based or checkpointed verify_chains, and the 57014 message (findings 'integrity
  check will exceed the 8s timeout', two copies): pilot data stays far under the limit
  for year 1. The nightly job (P34) gives a second path. Measure first.
- Perf seed, EXPLAIN checklist and the RLS policy rewrite to visible_employee_ids
  (finding 'no seeded 5-year dataset'): no pilot impact. Seeding history needs a
  chain-rebuild script.
- External anchoring of chain heads to HQ, and clock_head in the export header (finding
  'rolled-back chain cannot be detected', beyond the shrinkage check): HQ runs on the
  same VPS, so this adds little before the pilot. The limitation is documented instead
  (P34, P46).
- TypeScript chain verifier in packages/domain (finding 'canonical bytes not pinned', TS
  part): a second implementation to keep in sync. The pgTAP golden vectors (P34) cover
  upgrade risk.
- Merge-base upgrade-chains CI job (finding 'no CI guard for chained migrations', item
  3): the golden vectors plus the CI grep guard (P08) cover it more cheaply.
- Per-release service worker cache invalidation and pruning (finding 'SW static cache
  never invalidated'): low impact. The CACHE bump in P06 resets the cache once.
- Syncing offline clock events for other organizations (finding 'offline clock actions
  for org A stay unsent while in org B'): multi-employer users are unlikely among 1-2
  pilot SMEs. Revisit after the pilot.
- Per-org cx_site cookie: optional nicety in the org-switch finding.
- Kiosk name disambiguation or duplicate-name warning (finding 'two staff with the same
  name look identical'): low. The kiosk-setup guide (P14) advises adding an initial.
  Showing employee codes needs an owner decision.
- Night shift starting at 00:00 attributed to the wrong day (finding 'night shift
  clocked in just before midnight'): only affects blocks that start at 00:00. It needs a
  shared domain matching rule and a review of the export semantics. Revisit if a pilot
  customer has such shifts.
- Belgian public-holiday suggestions (part of the day-off finding): the dates must first
  be sourced in docs/legal-notes.md.
- Printable month overview for employees (part of the self-export finding): copy change
  now; the lawyer decides if more is needed.
- Ownership transfer CLI (`ops set-owner`) and a reactivate-member RPC (roles finding,
  items 3-5): rare in a pilot, the operator can handle it by hand, and re-invite stays
  blocked on purpose.
- `pnpm ops export-org` full JSON return package (org offboarding finding): the
  voorwaarden make the customer responsible for export, and existing signed exports
  cover hours and corrections.
- Agreement version recorded in audit_log via `ops activate --agreement` (DPA acceptance
  finding): a docs step (P10) and the version string (P38) are enough for 1-2 customers.
- Auto-withdrawing superseded employee requests on manager_correct (duplicate-fix
  finding, 'better option'): needs a migration and a security review. Clearer copy and
  the wizard notice (P17) cover the pilot.
- Sync through a route handler with AbortSignal (deploy-skew and timeout findings,
  optional): the client timeout and guarded reload (P05) are enough for the pilot.
- Kiosk offline queue (network-loss finding): the owner default says not for the pilot.
  It needs a signed offline design.
- Verwijderen van de duplicate finding entries: the roles, statute, invite-existing,
  site-switch, org-close, retention-cron, hosted-auth and form-hang findings each
  appeared twice or three times and were merged into single packages (P19, P07, P20,
  P04, P36/P37, P10, P10, P02).
