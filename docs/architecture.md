# Architecture (core contract)

This is the contract every implementer builds against. Change it by PR, together with an
ADR.

## Principles

- **Clients read, the database decides.** Browser and mobile clients read through RLS.
  Every mutation is a `public.rpc_*` wrapper that calls a `private.*` SECURITY DEFINER
  function (`set search_path = ''`). Only the wrappers are granted to `authenticated`.
- **Facts are appended, never edited.** `clock_events` and `audit_log` reject UPDATE,
  DELETE and TRUNCATE through triggers. A correction appends new events that supersede
  old ones.
- **Server time is authoritative.** `server_at = clock_timestamp()`. Client time is
  stored only as `client_captured_at`, for offline sync and skew flags.
- **Shifts are derived.** Shifts are computed from effective events by `@cloxa/domain`,
  which web, mobile and exports all share. The DB still enforces valid transitions on
  insert.

## Tenancy and identity

| Table              | Key columns                                                                                     | Notes                                                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations`    | id, name, timezone (default `Europe/Brussels`), settings jsonb                                  | settings: `location_capture` (off/clock_points), `retention_years` (≥5), `offline_clocking` (boolean, default on), `offline_max_skew_minutes` (1–4320, default 240) |
| `sites`            | id, organization_id, name, address, timezone, active                                            | multi-site from day one                                                                                                                                             |
| `memberships`      | id, organization_id, user_id → auth.users, role, status                                         | role: `owner`/`admin`/`manager`/`employee`; status: `invited`/`active`/`suspended`; unique (org, user)                                                              |
| `employees`        | id, organization_id, user_id (nullable), display_name, employee_code, statute, language, active | a worker **without a login** (kiosk-only) is valid; statute: `bediende`/`arbeider`/`student`/`flexi`/`interim`/`other`                                              |
| `site_assignments` | organization_id, site_id, employee_id or membership_id                                          | employees → sites they clock at; managers → sites they manage                                                                                                       |

Every tenant table carries `organization_id`. Composite foreign keys
`(organization_id, id)` keep cross-tenant references impossible. Organization and site
timezones must be names from `pg_timezone_names` (enforced by a trigger).

**Visibility**

- **Employee:** sees own `employees` row and own events.
- **Manager:** sees employees and events of assigned sites.
- **Admin and owner:** see the whole org, and only they read `audit_log`.

The policies compare ids with `private.visible_employee_ids()` and
`private.admin_organization_ids()`, computed once per query. The first gives the same
people as `private.can_see_employee(id)`, which functions use: change both together
(`supabase/tests/visible_sets.test.sql` compares them).

**Privileged roles** (`owner`, `admin`, `manager`) require fresh MFA for every
privileged read and write: `aal2` in the JWT **and** a `totp`/`webauthn` entry in `amr`
that is at most 12 hours old, **and** the JWT's `session_id` must still exist in
`auth.sessions` (missing or malformed claims fail closed). So sign-out everywhere and an
MFA reset end privileged access at once, not when the access token expires; employees
and the self-only fallback never need the session row. This is enforced in the database
by `private.has_fresh_mfa()` (SECURITY DEFINER, it reads `auth.sessions`), used by
`private.require_privileged(org_id)` and the RLS helpers, not only in the UI. The
30-minute idle timeout lives in app code; the database cannot see idleness. Without
fresh MFA a privileged member sees only their own rows, like an employee.

## Time facts

**`clock_events`** (append-only, hash-chained per organization)

- **Identity:** `id`, `organization_id`, `site_id`, `employee_id`.
- **Event:** `type` is one of `clock_in`, `clock_out`, `break_start`, `break_end` or
  `void`.
- **Timing:**
  - `occurred_at` is the time the fact refers to. It equals `server_at` for live
    clocking, the captured device time for offline events and the approved time for
    corrections. The append trigger enforces `occurred_at = server_at` for every
    non-`correction` source, except `offline` app events, whose `occurred_at` must lie
    in `[server_at − 72 h, server_at]` (refused otherwise, never moved). A late offline
    event (`offline_skew`, see below) is stamped at `server_at`; its captured time must
    still lie in that window.
  - `server_at` is the insert time, stamped by the append trigger.
  - `client_captured_at` is nullable.
- **Provenance:**
  - `source` is one of `app`, `kiosk`, `mobile` or `correction`.
  - `offline` (boolean, default false): queued on the device and synced later (ADR 006).
    Only for `source='app'`, with `client_captured_at = occurred_at`, or (late)
    `occurred_at = server_at`.
  - `device_id` is nullable.
  - `geo` is nullable: one point, only when the org setting allows it.
  - `work_location` is nullable: `site` or `home`, only on a `clock_in`, only when the
    org has the telework module on (ADR 008). A kiosk clock-in records `site` then. An
    adjust correction of a clock-in keeps its location.
- **Links:**
  - `supersedes_event_id` is nullable. The row it points to stops being effective.
  - `correction_id` is nullable.
- **Integrity:**
  - `actor_user_id`: the signed-in user. Null only for kiosk events (a CHECK requires
    `source='kiosk'` and a `device_id` then); their audit rows have a null actor and
    `metadata.device_id`.
  - `idempotency_key` is unique per `(organization_id, employee_id)`. A replay with the
    same key returns the original event; one employee's key never touches another's.
  - `prev_hash` and `hash` (bytea).

**Hash chain**

- `hash = sha256(prev_hash || canonical_bytes(row))`. The first event in an org uses 32
  zero bytes as `prev_hash`.
- Canonical bytes (`clock_events`): UTF-8 of the `|`-joined id, org, site, employee,
  type, `occurred_at` and `server_at` (both as epoch µs), `client_captured_at` (epoch
  µs), source, `supersedes_event_id`, `correction_id`, `actor_user_id`, `device_id`,
  `geo` (jsonb text). Every null is an empty field (`concat_ws` skips nulls, so each
  nullable value is coalesced). Offline rows append `|offline`; rows with a work
  location then append `|work_location=site` or `|work_location=home`. All other rows
  keep exactly these 14 fields, so hashes from before those columns existed stay valid.
- Canonical bytes (`audit_log`): id, org, `actor_user_id`, action, entity, `entity_id`,
  `metadata` (jsonb text) and `created_at` (epoch µs), same rules.
- Appends take `pg_advisory_xact_lock` on the org, so the chain is linear; unique
  `(organization_id, prev_hash)` makes a fork impossible.
- `private.hash_chain_heads` stores each chain's head (id, hash, length) so an append
  finds its predecessor in O(1). Verification walks the links from genesis and uses the
  head only to detect a removed tail or an edited head.
- `private.verify_clock_chain(org_id)` / `verify_audit_chain(org_id)` return the first
  broken row, or null (`service_role` may call them). Owners with fresh MFA use
  `public.rpc_verify_chains(org)`.
- **Lock order** inside one transaction: 1003 (per employee) → 1002 (clock chain, per
  org) → 1001 (audit chain, per org). Correction approval and withdrawal follow it, and
  corrections reject an `occurred_at` in the future. The auth limiter uses 1004 (email
  hash) → 1006 → 1005 (IP hash) and never combines them with the other locks. Every
  kiosk path follows: 1008 (pairing, global) or 1007 (PIN checks, per device) → the
  `kiosk_devices` row → its `kiosk_pairing_codes` rows → 1003 → 1002 → 1001. Revoking
  and issuing a code start at the device row. 1007 and 1008 are never held together;
  purges of old attempts skip locked rows. The closed-organization jobs (ADR 018) take
  the organization row first and no chain locks; 1012 (per organization) serializes the
  purge with the integrity check, which only tries it and skips an organization being
  purged. The integrity check takes 1013 first and only tries it. `close_organization`
  locks memberships before employees, the reverse of `change_member_role` and
  offboarding (employee row, then membership). Accepted: the row sets are disjoint
  (closing takes the organization's non-suspended memberships and kiosk rows; the other
  two paths take one person's rows, and the `a_refuse_when_org_closed` triggers stop
  them once the organization is closed). A new path must not mix the two orders.
- **Advisory lock keys** (`pg_advisory_xact_lock(key, hashtext(id))`; the migration
  headers are the source):

  | Key  | Guards                                          | Key  | Guards                                        |
  | ---- | ----------------------------------------------- | ---- | --------------------------------------------- |
  | 1001 | audit chain, per org                            | 1007 | kiosk PIN checks, per device                  |
  | 1002 | clock chain, per org                            | 1008 | kiosk pairing, global                         |
  | 1003 | per employee                                    | 1010 | pilot-request limiter, email hash (then 1011) |
  | 1004 | auth limiter, email hash (then 1006, then 1005) | 1011 | pilot-request limiter, IP hash                |
  | 1005 | auth limiter, IP hash                           | 1012 | sites and purge, per org                      |
  | 1006 | auth limiter, subject hash                      | 1013 | integrity check, one step at a time           |
  | 1009 | unused                                          |      |                                               |

  A new key needs a line here and in the header of the migration that introduces it.

**Chain rules for migrations** (ADR [004](decisions/004-exports.md),
[007](decisions/007-gdpr-retention.md), [017](decisions/017-integrity-checks.md)):

- A migration never UPDATEs, DELETEs, TRUNCATEs or backfills `clock_events`, `audit_log`
  or `private.hash_chain_heads`, and never disables or drops their triggers. CI
  (`.github/scripts/migration-chain-guard.pl`) fails on it; an opt-out needs a reason
  and review.
- A new chained column is only an optional suffix of the canonical bytes (like
  `|offline`), with a golden-hash case in `supabase/tests/chain_vectors.test.sql`, so
  old hashes stay valid. Any other change to the canonical bytes needs an ADR.

**Effective events** are events that no other event supersedes; a `void` supersedes
without replacing.

**Valid transitions** per employee, on effective events ordered by `occurred_at`:

- `off → clock_in → working`
- `working → break_start → on_break → break_end → working`
- `working → clock_out → off`

Live clock RPCs enforce this under a per-employee lock. Correction approval re-validates
everything from the earliest affected event to the latest one, under the same lock.

**`schedules`** (versioned, never overwritten)

- Columns: `employee_id`, `version` (per employee), `valid_from`, `pattern` jsonb,
  `notified_at` (server time the version was published to the employee), `created_by`,
  `day_change` (one day off or other hours, not a weekly schedule). Append-only through
  triggers; audit rows record who set what.
- `pattern`:
  `{ "mon": [{ "start": "08:00", "end": "12:00" }], …, "exceptions": [{ "date", "blocks" }] }`.
  Local wall times in the org timezone; per day at most 6 sorted, non-overlapping
  blocks; only the last may cross midnight; `24:00` is a valid end; at most 100
  exceptions; at most 16 KiB. Checked by `private.is_valid_schedule_pattern`.
- The weekly version in force on a day has the latest `valid_from` on or before it
  (highest `version` on ties). A `day_change` version counts for the day `valid_from`
  only, over any weekly version (the newest for that day wins). An exception replaces
  that day's blocks (`[]` = day off). Nothing is planned after `employees.left_at` or on
  `employees.away_periods` (the days between leaving and coming back).
- `rpc_set_schedule(employee, valid_from, pattern, day_change = false)`: privileged with
  fresh MFA, manager-scoped; a manager only for employees and people without a login,
  never themselves (the rule of `rpc_manager_correct`; `rpc_set_employee_module_data`
  has it too). `valid_from` within one year back and two years ahead.
- `rpc_schedule_for(employee, from, to)`: at most 93 days, rows
  `{day, start_at, end_at}` expanded in the org timezone, so DST days get their real
  length. A nonexistent local time moves forward by the gap; an ambiguous one resolves
  to the later (standard-time) instant; blocks that collapse to zero length are dropped.
- It is the baseline for deviation reporting. Part-time schedule notices must be given
  at least 7 working days ahead (`legal-notes.md` §1.2).

**Offline clocking (ADR 006)**

- `rpc_clock_offline(type, key, site, captured_at)`: the caller's own record, if
  `settings.offline_clocking` is not false. Same locks and order as live clocking (1003
  → 1002 → 1001). Returns `{outcome, event_id, correction_id, reason}`; a replay of the
  key returns the original `recorded` (with its request, if any) or
  `correction_requested` answer.
- `recorded` (`occurred_at = captured`, `offline = true`) when the time is in the
  72-hour window (5 minutes of margin for the chain lock), no more than
  `settings.offline_max_skew_minutes` (default 240) before the sync, strictly after the
  latest effective event, the transition is valid and the site is assigned.
- `recorded` at the server time (`occurred_at = server_at`, `offline = true`,
  `client_captured_at` = the device time) when only the skew setting is exceeded, plus a
  pending `adjust` request of that event to the captured time (`offline = true`,
  `offline_reason = 'offline_skew'`); `correction_id` and `reason` carry it. With 20
  pending requests the event is recorded without the request. The shift never stays open
  waiting for a manager. An event captured after a late event's device time but before
  its server time (a queued offline period, synced oldest first) is recorded the same
  way, even within the skew setting. "Latest effective event" compares with the device
  time of late offline rows.
- Otherwise a pending `add` request, reason "Offline geregistreerd", `offline = true`,
  `offline_reason` (`outside_window`, `offline_skew`, `later_event_exists`,
  `invalid_transition`, `site_not_assigned`), when the time is not in the future and
  within `correction_max_age_days`.
- `rejected` (not stored): `offline_disabled`, `captured_in_future` (more than 5 minutes
  ahead; less gets the server time), `captured_too_old`, `site_inactive`,
  `time_conflict` (the instant of an effective event), `too_many_pending`.

**`correction_requests`**

- Columns: `employee_id`, `requested_by`, `kind` (`add`, `adjust` or `remove`),
  `target_event_ids`, `proposed` jsonb, `reason` (≤280 chars, UI warns: no medical
  details), status (`pending`, `approved`, `rejected` or `withdrawn`), `decided_by`,
  `decided_at`, `decision_note` (≤280), `offline`, `idempotency_key` and
  `offline_reason` (set only by `rpc_clock_offline`: an `add`, or an `adjust` of one
  late event with `offline_skew`). Only the decision of a pending request may change,
  once; rows are never deleted.
- `proposed = {"events": [...]}`: `add` 1–8 `{type, occurred_at, site_id}` at assigned,
  active sites; `adjust` one `{target_event_id, occurred_at}` per target (type and site
  kept); `remove` none. Times are ISO 8601 with an explicit offset, strictly increasing
  within one proposal, and never equal to an effective event of the employee (checked at
  request and again at approval).
- `rpc_request_correction`: the caller's own effective events only. Proposed times (and
  targets) must be at most `settings.correction_max_age_days` old (org setting, 1–365,
  default 60) and not in the future. The proposal is replayed against the live
  transition rules up front. At most 20 pending requests per employee.
- `rpc_withdraw_correction`: the requester, while pending.
- `rpc_decide_correction(id, 'approved'|'rejected', note)`: privileged with fresh MFA,
  manager-scoped. Managers and admins never decide their own request; an owner must. An
  owner may decide their own (single-owner businesses); the decision's audit row then
  carries `self_decided: true`. Approval, in one transaction under the employee lock:
  re-checks that the targets are still effective, replays the employee's effective
  events from the earliest affected instant to the end with the live rules
  (`invalid_sequence` otherwise, nothing changes), then appends events with
  `source='correction'`, `correction_id`, `supersedes_event_id` and `occurred_at` = the
  proposed time (`remove` appends `void` events at the original time). Each appended
  event gets its own `clock_event.recorded` audit row, plus one for the decision (with
  `origin`). The original events stay forever. After the 1003 lock, approval locks the
  employee row `FOR SHARE` and refuses (`employee_inactive`, `employee_anonymised`)
  someone who left or was anonymised; rejection stays possible.
- Reasons are trimmed (spaces, tabs, newlines) before the length check and stored
  trimmed.
- `rpc_manager_correct(employee, kind, targets, proposed, reason)` (ADR 010): privileged
  with fresh MFA, manager-scoped, for an active employee (kiosk-only staff included).
  Same bounds and checks as a request, reason mandatory. In one transaction under the
  employee lock (then the row `FOR SHARE`) it writes a row with `origin = 'manager'`
  (immutable; default `employee`) and approves it through the path above, so nothing
  stays pending and the employee's cap of 20 does not apply. Own record: the decision
  rule (`self_correction_not_allowed`; an owner may, audited `self_decided`). Target
  role: a manager corrects employees or login-less staff only, only an owner corrects an
  owner (`not_authorized`). At most 60 per actor per hour (`54000`
  `correction_rate_limited`). The employee reads the row, reason included, and `origin`
  is in the data-subject export.
- Clock and request rate limits (`54000`): `rpc_clock` refuses the 13th live app press
  (not kiosk, not offline, not corrections) within 10 minutes (`clock_rate_limited`),
  after the idempotent replay. `rpc_clock_offline` refuses the 101st offline event per
  hour or the 301st per 24 hours (`clock_rate_limited`) and an offline request beyond 20
  per hour (`correction_rate_limited`; a late event is then recorded without its adjust
  request). `rpc_request_correction` refuses more than 20 created per hour, withdrawn
  included. Offline refusals keep the entry queued on the device; the live one shows a
  message.

## Modules (ADR 008)

- `org_modules(organization_id, module, enabled, config)` and
  `employee_module_data(organization_id, employee_id, module, data)`. `module` is one of
  `student`, `flexi`, `interim`, `overuren`, `telework` (checked in SQL); `config` and
  `data` are JSON objects of at most 8 KiB. Their shape is checked app-side with zod
  (`@cloxa/modules`).
- Reads: every active member reads their org's modules (the app needs to know if
  telework is on); module data follows `can_see_employee`.
- `rpc_set_org_module(org, module, enabled, config)`: owner/admin, fresh MFA.
  `rpc_set_employee_module_data(employee, module, data)`: privileged, fresh MFA, visible
  employee, module enabled, applicable to the employee's statute
  (`private.module_statutes`, mirrored in `@cloxa/modules` and compared by a unit test),
  not anonymised. Both audited with keys only, plus for module data the sha256 of the
  old and new data and, for interim, the old and new agency name (a company, not a
  person).
- `rpc_clock`, `rpc_clock_offline` and `rpc_kiosk_clock` take an optional
  `p_work_location`: refused (`telework_disabled`) unless telework is on, and
  `invalid_work_location` on anything but a clock-in.
- Anonymisation deletes module data; the subject export includes it.

## Onboarding and members

- `rpc_admin_create_organization` (service_role): wraps `private.create_organization`.
- `invitations`: org, lowercased email, role (`admin`/`manager`/`employee`), employee,
  site ids, status (`pending` → `linked` → `accepted`, or `revoked`), `expires_at`
  (created + 7 days). One open invitation per email and org; an expired one is closed
  (as `revoked`, cause `expired` in the audit row) when the email is invited again. No
  token: Supabase owns the code and link in the mail.
- `rpc_revoke_invitation(id)`: privileged with fresh MFA; owners and admins revoke any
  open invitation, a manager only their own. Closing removes the never-activated
  membership and login link, deactivates the invitation's employee row and releases its
  employee code (unless hours were registered). Offboarding someone who never accepted
  closes the invitation too (cause `offboarded`). Revoked or expired invitations can be
  neither linked nor accepted.
- `rpc_invite_member`: privileged with fresh MFA. Managers invite only employees, only
  onto sites they manage; owners and admins may invite managers and admins. Creates the
  employee row (no login yet) and its site assignments; returns the invitation id.
- The server action then makes the login with `auth.admin.createUser` (confirmed, no
  password: Supabase sends no code to an unconfirmed login while sign-ups are off),
  mails the invitation and calls `rpc_link_invited_user(invitation, user)`
  (service_role). A code or button from that mailbox is the only way in, on `/login` for
  as long as the invitation is open. If the mail fails, the new login is deleted again.
  Linking requires the auth user's email to match, creates the membership with status
  `invited`, attaches the login to the employee row and, for managers, the managed
  sites.
- `rpc_resend_invitation(id)`: same scope as revoking; renews an open invitation for 7
  days (once a minute) and returns the e-mail. The server repeats the mail steps and
  then calls `rpc_confirm_invitation_resent`, which writes the audit row (a failed mail
  is not audited). When `createUser` answers `email_exists`, the login is found with
  `rpc_invited_auth_user_id(invitation)` (service_role, no e-mail input), linked, and
  sent the same mail; it is not changed (only one that was never confirmed gets
  confirmed). The mail is the magic-link template, which shows the invitation text when
  the app passes the redirect `cloxa://uitnodiging`. The UI shows one neutral success
  text either way. At most 60 invitations per actor per hour (ADR 012).
- A login that already has an active membership is never auto-accepted into another
  organization. `/start` sends it to `/kies-organisatie`, where
  `rpc_my_pending_invitations`, `rpc_accept_invitation` and `rpc_decline_invitation`
  (self only; a decline closes the invitation like a revoke, audited with cause
  `declined`) let the person decide.
- `rpc_create_staff(org, name, code, sites)`: a person without a login, on at least one
  active site (managers: managed sites), for the kiosk; the web goes on to the PIN.
  `rpc_update_employee(employee, name, code, sites)`: same hierarchy as the PIN; never
  after leaving; no role or statute; a site with the person clocked in cannot be
  removed.
- Statute ([ADR 013](decisions/013-employee-statute.md)): `rpc_create_staff` takes
  `p_statute`; `rpc_set_employee_statute` changes it for the whole record (no history),
  fresh MFA, 60 per actor per hour. Module data stays but is hidden when the statute no
  longer fits.
- Roles ([ADR 014](decisions/014-member-roles.md)): `rpc_change_member_role` and
  `rpc_set_manager_sites`, owner/admin only, fresh MFA, 60 per actor per hour. Never
  owner, never oneself; a role change clears the person's managed sites and does not
  sign anyone out (the role is read live).
- `rpc_invite_existing_employee(employee, email, role)`
  ([ADR 015](decisions/015-invite-existing-employee.md)): a login for a kiosk-only
  record, under lock 1003, same gates and 60 per hour as `rpc_invite_member`.
- `rpc_create_site(org, name)` / `rpc_update_site(site, name, active)` (owner/admin):
  sites are deactivated, not deleted. The last active site and a site with someone
  clocked in stay. Inactive means: nobody clocks there (roster, PIN checks and
  `rpc_clock` refuse it), new invitations, staff and kiosks cannot use it; assignments
  and kiosks are kept.
- `rpc_accept_membership()`: the invited user activates their linked, unexpired
  memberships (never a suspended one).
- `rpc_am_privileged(org)`: read-only, any signed-in user: whether the caller is still
  privileged in the organization (fresh MFA, a live session, an active
  owner/admin/manager membership). The `/manage` layout asks once per request; on "no"
  for an aal2 manager it sends them to `/auth/afgemeld`, which signs out locally and
  shows "Je bent afgemeld".
- `rpc_sign_out_everywhere(employee)`: privileged with fresh MFA (managers: employees
  only; owners only by an owner); refused for a login that has only been invited here.
  Deletes the login's `auth.sessions` (cascading to refresh tokens); access tokens
  already issued stop working for privileged access at once (`has_fresh_mfa` checks the
  session) but stay valid for an employee's own records until they expire. Sessions
  belong to the login, not to an org, so this signs the user out of **every**
  organization they belong to, not only the caller's.
- Offboarding ([ADR 016](decisions/016-offboarding-and-leavers.md)):
  `rpc_offboard_employee` refuses an open shift (`open_shift`) and ends the login's
  sessions only when it has no other active membership (people working elsewhere stay
  signed in). A leaver keeps only the JSON self-export at `/mijn-gegevens`
  (`rpc_my_data_export`, `rpc_has_leaver_records`), no live screens. For 30 days after
  `left_at` managers may still correct hours up to `left_at`
  ([ADR 010](decisions/010-manager-corrections.md)); clocking stays refused.

## Audit

**`audit_log`** is append-only and hash-chained per org, the same way as `clock_events`.

- Columns: `actor_user_id`, `action`, `entity`, `entity_id`, `metadata` jsonb.
- `metadata` holds no free-text reasons and no PII beyond IDs.
- Every mutating RPC writes at least one row (through `private.write_audit`); a
  correction approval writes one per appended event plus one for the decision. Export
  downloads write one too. Tenant-less calls (the attempt limiter) have no audit row.
- There is no external anchor. The chains detect an edit inside the history; a rollback
  or truncation by someone who can also rewrite `private.integrity_checks` and the
  heads, or a restore of the whole database to an older state, goes undetected
  ([ADR 017](decisions/017-integrity-checks.md),
  [runbooks/integrity.md](runbooks/integrity.md)).

## Kiosk (ADR 005)

- `kiosk_devices` (one site each; `secret_hash` = sha256 of the 256-bit device secret,
  never granted), `private.kiosk_pairing_codes` (sha256 of an 8-character code, one use,
  10 minutes), `employee_pins` (bcrypt cost 10; `pin_hash` never granted),
  `private.kiosk_attempts` (failures, 24-hour purge, blocked calls not recorded).
- Owners/admins with fresh MFA: `rpc_kiosk_create(site, name)`,
  `rpc_kiosk_new_pairing_code(device)`, `rpc_kiosk_revoke(device)`. PINs:
  `rpc_set_employee_pin` (privileged, manager-scoped; managers only for role `employee`
  or no login) and `rpc_set_my_pin` (self, no MFA). 4–6 digits, not all equal, not a
  straight run (`pin_too_simple`). A new PIN lifts that employee's lockouts.
- Anon (and authenticated, JWT ignored): `rpc_kiosk_pair(code)`,
  `rpc_kiosk_roster(secret)`, `rpc_kiosk_status(secret, employee, pin)`,
  `rpc_kiosk_clock(secret, employee, pin, type, key)`. Refusals are rows, not errors, so
  the failure record and its audit row survive. Anon sees uniform codes only
  (`pin_invalid` for a wrong PIN, an unknown employee, another site, no PIN).
- What a tablet shows is a setting per device (ADR 019): `roster_view` (`names`,
  `status`, `times`) and `show_own_hours`, changed with
  `rpc_kiosk_set_display(device, view, own)`. The web uses `rpc_kiosk_board(secret)` for
  the start screen and `rpc_kiosk_visit(secret, employee, pin)` for the PIN check plus
  the own record; both leave out what the setting does not allow. `roster` and `status`
  stay for one release.
- Limits: 5 wrong PINs per employee per device in 15 minutes lock that pair for 15
  minutes; 30 per device pause the device 15 minutes. Calls during a lockout answer
  `pin_locked` silently (not recorded, not audited). PIN failures are audited
  (`kiosk.pin_failed` with a reason); pairing failures have no org, so no audit row.
- A paused device is lifted by an owner/admin with fresh MFA: `rpc_kiosk_unpause`
  (audited `kiosk.device_unpaused`; clears the device's recent failures; `not_paused`
  otherwise).
- Pairing: brute force is infeasible (40-bit codes, 10 minutes, serialized by 1008). A
  global safety valve refuses further wrong codes after 5000 failures in 15 minutes
  (anon has no org); a valid code still pairs. Operators watch the count with
  `rpc_kiosk_pairing_failures()` (service_role); the server log gets a line every 100
  failures from 500 on.
- Web: `/kiosk` uses only the anon client plus the `cx_kiosk` cookie (httpOnly, Strict,
  path `/kiosk`, 1 year). Kiosk clocking shares `private.append_live_event` with
  `rpc_clock`.

## Exports

- **`exports`** holds append-only, server-signed snapshots (ADR 004). Content is only
  readable through `rpc_record_export_download`, which writes `export.downloaded` first.
- Employee self-exports are built on the fly from their own rows and audited as
  `export.self_downloaded`; they are not stored or signed.
- The team's schedule for Excel is built from what the viewer may read and audited as
  `export.schedule_downloaded` (weeks and chosen ids, no names); no row, no file.
  Printing the page leaves no row.
- With modules on, the header lists them (`modules`) and each row carries a `modules`
  object with the columns of the modules that apply to that employee. `interim_agency`
  (header and `exports.interim_agency`) marks an export of one agency's workers; the RPC
  checks every row's employee has the interim statute and that agency. Agency names hold
  no control characters.
- `cloxa.export.v1` allows these **additive optional keys** (`modules`,
  `interim_agency`, a row's `modules`) without a new version; every other unknown key is
  refused, by the RPC and by our own verifier (`exportContentSchema`). Removing or
  renaming a key means a new version.
- **`cloxa.export.v2`** (ADR 011) adds the correction history: `corrections` (approved
  and rejected requests touching the period: requester, reason, decider, note, original
  and new events with ids) and `correction_ids` per shift. It is read with
  `rpc_export_corrections` (privileged, fresh MFA, site scope, visible employees; names
  and roles, no e-mail; reason and note null for anonymised employees; max 5000).
  `create_export` accepts v1 and v2 and checks each listed correction against the stored
  request; v1 stays valid and verifiable. Downloads: `json` (signed), `csv`,
  `correcties` (CSV) and `controle` (signed manifest of the three files' hashes), the
  last two for v2 only, each audited by format.
- Old exports are purged daily per organization by `private.run_retention` (ADR 007).

## Retention and data-subject access (ADR 007)

- `employees.left_at` (date) and `anonymised_at`.
  `rpc_offboard_employee(employee, left_at?)` and `rpc_reinstate_employee(employee)`:
  privileged with fresh MFA, manager-scoped, never an owner or oneself.
- `private.run_retention()` (pg_cron, daily 01:15 UTC; granted to no role) anonymises
  leavers whose `left_at` and facts are older than `greatest(retention_years, 5)` years
  and purges exports. Facts and chains stay; names, codes, free text, PINs, invitation
  emails and logins go, also the login of someone who was invited but never joined.
- `private.integrity_step()` (pg_cron `cloxa-integrity-step`, every 2 minutes from 03:00
  to 04:58 UTC) verifies both chains of every organization in short transactions and
  compares row counts with the previous green run; `private.integrity_report()`
  (`cloxa-integrity`, 05:00 UTC) raises on a break or an unchecked chain. Granted to no
  role, no `audit_log` rows (ADR 017).
- `rpc_subject_export(employee)` (owner/admin, fresh MFA) and `rpc_my_data_export()`
  (self): one audited JSON document per person and org.
- `rpc_update_org_settings(org, retention_years 5–10, offline_clocking, offline_max_skew_minutes 1–4320, correction_max_age_days 1–365)`:
  owner/admin, fresh MFA.

## Closing an organization (ADR 018)

`pnpm ops close-org` (service_role) sets `closed_at`, revokes kiosks and suspends all
members except active owners/admins, who read and export for 30 days. Then, per
organization in its own subtransaction: `cloxa-anonymise-closed` removes names, texts,
exports and logins without another membership (facts stay as UUID rows, chains verify);
one year after closing `cloxa-purge-closed` deletes every row and keeps a tombstone (id
and dates, no name). A before-row trigger on every tenant table refuses writes for a
closed organization, except through the jobs' own bypass rows. Steps and failures:
[runbooks/close-organization.md](runbooks/close-organization.md).

## Scheduled jobs (pg_cron, UTC)

All run only when `pg_cron` is available (see [deploy.md](deploy.md) §6); none is
granted to an API role.

| Job                      | When                     | Function                          | ADR |
| ------------------------ | ------------------------ | --------------------------------- | --- |
| `cloxa-purge-attempts`   | hourly                   | `private.purge_attempts()`        | 003 |
| `cloxa-retention`        | 01:15                    | `private.run_retention()`         | 007 |
| `cloxa-anonymise-closed` | 01:45                    | `private.run_org_anonymisation()` | 018 |
| `cloxa-purge-closed`     | 02:00                    | `private.run_org_purge()`         | 018 |
| `cloxa-integrity-step`   | 03:00–05:00, every 2 min | `private.integrity_step()`        | 017 |
| `cloxa-integrity`        | 05:00                    | `private.integrity_report()`      | 017 |

## Auth and sessions

- Signup is disabled; accounts exist only by invitation.
- **Employees** sign in with an email one-time code or a magic link. The same email
  carries both. Passkeys come later. There is no password. They stay signed in on their
  own device (see ADR 002).
- **Privileged roles** use TOTP, or a passkey once Supabase supports it.
  - Their JWT must carry `aal2`.
  - The app enforces a 30-minute idle timeout and a 12-hour absolute limit. When either
    expires, the user must re-verify MFA.
  - Recovery codes are hashed and single-use. **TODO:** not built yet; until then a lost
    TOTP factor is reset by an operator with the Auth admin API.
  - The idle clock is the signed httpOnly cookie `cx_act`, refreshed by `proxy.ts` on
    `/manage` navigations, server actions and the page's report of a click or key press
    (`POST /manage/actief`), never on automatic refreshes; the `/manage` layouts and
    pages decide with the same pure function (`apps/web/src/lib/auth/mfa.ts`).
- Auth calls (OTP request and verification) go through server actions that check the
  attempt limiter below first. Supabase's own rate limits then see the server, so the
  per-IP limits here use the client IP from the trusted proxy header.
- **Turnstile** (optional, public pilot form only): when `TURNSTILE_SITE_KEY` and
  `TURNSTILE_SECRET_KEY` are both set, the `/aanvragen` form carries a Cloudflare
  Turnstile token, checked server-side (siteverify, with the expected action) before the
  limiter. Only on that page does the CSP allow `https://challenges.cloudflare.com` in
  `script-src` and `frame-src`. Employees and managers sign in without it (`/login`,
  `/auth/confirm`): no Cloudflare processing of staff data; the attempt limiter below
  protects those forms. Off locally and in e2e; setting only one key fails at startup.
- **Supabase Auth limits and outages**: a 429, 5xx or timeout never ends a login (ADR
  002). On code or link verification it shows "Inloggen lukt nu even niet" instead of
  "wrong code", and a link press refused that way is not counted as a failed link. A
  failed login mail changes nothing on screen (no enumeration); its code is logged and
  reported to HQ (`/ops/otp_request`).
- **Attempt limiting** (`private.auth_attempts`, keyed HMAC-SHA256 hashes only, pepper
  `AUTH_HASH_PEPPER`; ADR 003). The server calls
  `rpc_auth_attempt(kind, email_hash, ip_hash, subject_hash)` (service_role) before
  every attempt and `rpc_auth_attempt_reset(key_hash)` after a success. The limiter
  covers only the app path (our server actions); a direct call to Supabase Auth with the
  publishable key skips it and is bounded by the hosted Auth limits only
  ([deploy.md](deploy.md) §3). Blocked calls are not recorded; rows older than 24 hours
  are purged by the call and by the hourly `private.purge_attempts()` job (pg_cron
  `cloxa-purge-attempts`, granted to no role; it also clears `kiosk_attempts` and stale
  pairing codes). No organization, so no audit row. When the client IP is unknown,
  `ip_hash` is null and every IP-keyed rule is skipped (there is no shared "unknown"
  bucket).
  - `otp_request`: 3 per email + IP and 150 per IP per 15 minutes; 10 per email per
    hour. A blocked request gets the same screen but no flow cookie (only the limit of
    the IP is said out loud, it depends on nothing else), and the email is sent in
    `after()` so known and unknown addresses answer equally fast.
  - `otp_verify`: 5 failures per login flow (email plus a random nonce in the signed
    `cx_flow` cookie), then blocked 15 minutes; 200 per IP per 15 minutes. No per-email
    ceiling: typing wrong codes cannot lock out the real user's own flow.
  - `link_verify`: a check only; failures are recorded afterwards
    (`rpc_auth_link_failure`). 30 failures per IP per 15 minutes; 300 failures overall
    per 10 minutes pause link sign-in for everyone, and `/auth/confirm` asks people to
    type the code from the same email instead. `/auth/confirm` only renders a button on
    GET; the token is spent on the POST (server action), so mail scanners and cross-site
    pages cannot sign anyone in.
  - `totp_verify`: 5 failures per user id, then blocked 15 minutes; never the email key.
    A check Supabase did not answer is given back (`rpc_auth_attempt_undo`).
- **Client IP** (`CLOXA_PROXY_MODE`, required in production, `none` by default
  elsewhere): `vercel` trusts only `x-real-ip` (never `x-forwarded-for`); `append:<n>`
  takes the n-th `x-forwarded-for` hop from the right (for proxies that append); `none`
  trusts no header, so only the per-email and per-flow limits apply (logged once at
  startup). IPv6 is limited per /64. The IP is also forwarded to Supabase Auth as
  `X-Forwarded-For`; hosted Supabase may ignore it, so our limiter remains the backstop.
- **Privileged session check** (P45): `/manage` calls `rpc_am_privileged` once per
  request (see Onboarding and members); "no" for an aal2 manager goes to
  `/auth/afgemeld`.
- **Web first** (owner, 2026-12-10): the web app in desktop and laptop browsers comes
  first. Phone-specific work (PWA install, offline cold start, older devices, kiosk
  tablet install) comes later; mobile layouts must keep working.
- **First TOTP factor**: after a successful `confirmEnrolment` the factors are listed
  again; if another verified TOTP factor exists (two enrolments raced), the new one is
  unenrolled and the user sees "Er is al een beveiligingsapp gekoppeld".
- The service key is used only in server-side code, never for reading or writing user
  data on a user's behalf: sending invitations (after the privileged, audited
  `rpc_invite_member`) and `rpc_link_invited_user`, `rpc_admin_create_organization`
  onboarding, and the attempt limiter.

## Packages

- **`@cloxa/domain`**
  - `deriveShiftState`, `effectiveEvents`, `deriveShifts` (gross, breaks, net, overnight
    handling), `deviationFromSchedule`.
  - Pure functions, fully unit-tested.
- **`@cloxa/db`**
  - Generated types, plus `rpc.*` typed wrappers with zod input schemas.
- **`@cloxa/modules`**
  - The module registry and contract (ADR 008): counters, hints, fields and export
    columns per module. Pure functions over `@cloxa/domain` shifts.
