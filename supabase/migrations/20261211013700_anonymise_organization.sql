-- P37: anonymise a closed organization 30 days after closing (ADR 018).
--
-- Owner decision (2026-12-10/11): 30 days after the operator closed the organization,
-- everything is anonymised automatically (nightly pg_cron). Deleting everything stays a
-- manual act on explicit request (docs/runbooks/close-organization.md).
--
-- WHAT STAYS. The facts: clock_events, audit_log, schedules, correction requests (without
-- their free text), sites and employees as rows with their UUIDs. Both hash chains keep
-- verifying: nothing in a chained row is updated or deleted, and the job appends exactly
-- one counts-only audit row. CLAUDE.md asks for time records to be kept at least 5 years
-- and then anonymised: de-identified records satisfy both. They are pseudonymous rather
-- than anonymous in the strictest sense (a UUID, times, sites and, if the organization had
-- location capture on, the clock-in point, which is part of the hash input and so cannot be
-- removed without breaking the chain). Real erasure is the manual path.
--
-- WHAT GOES. Names (employees: "Voormalig medewerker xxxxxx"; sites; kiosk names; the
-- organization name), employee codes, PIN hashes, invitation e-mails and login links,
-- free-text correction reasons and decision notes, module data and module config, signed
-- exports (they contain names), the linked pilot request (contact person), and every login
-- that has no other membership anywhere (the auth user, with its e-mail and sessions).
-- Owners, admins and everyone else lose access at once: all memberships are suspended and
-- removed; a login that also works elsewhere keeps its sessions, any other login is signed
-- out. Rows of other organizations are never changed, with one exception: when a login
-- is deleted, private._release_login sets invitations.user_id to null on that login's
-- revoked or anonymised invitations in other (open) organizations, because the foreign key
-- would otherwise block the delete (this is the existing retention behaviour). A closed
-- organization is never written to that way: its invitation keeps the login, and the login
-- stays. A deleted login's rows in auth.audit_log_entries (e-mail, IP) go with it.
--
-- THE BYPASS. P36's write guard refuses every write for a closed organization. The job must
-- write, so the guard asks one more question: is there a row in private.anonymisation_bypass
-- for this organization that was written by THIS transaction? The row is inserted and deleted
-- inside private.anonymise_organization, a SECURITY DEFINER function no API role may execute,
-- into a table no API role can read or write (no grants, RLS on, in the private schema). A
-- client cannot trigger it: it has no way to run that function or insert that row; a row
-- left over from another transaction (or one that only exists uncommitted in another
-- session) never matches pg_current_xact_id(); and there is no session setting to flip.
--
-- Lock order stays: kiosk 1008/1007 -> device rows -> employee rows -> clock chain 1002 ->
-- audit chain 1001. This job takes the organization row first (NO KEY UPDATE, like
-- closing), the device advisory locks (1007), device rows, employee rows, and last, through
-- write_audit, the audit chain. It never touches the clock chain.

-- 1. Marker and bypass ------------------------------------------------------------------------

alter table public.organizations add column anonymised_at timestamptz;

alter table public.organizations
  add constraint organizations_anonymised_check check (anonymised_at is null or closed_at is not null);

comment on column public.organizations.anonymised_at is
  'Set by private.anonymise_organization (nightly job) once a closed organization was anonymised. Facts stay, identity is gone (ADR 018). Never unset.';

create table private.anonymisation_bypass (
  organization_id uuid primary key,
  -- The transaction that wrote the row; the guard only honours its own transaction.
  xact_id xid8 not null
);

comment on table private.anonymisation_bypass is
  'One row per organization, only while private.anonymise_organization runs, in its own transaction. Lets the P36 write guard through. Granted to no role.';

alter table private.anonymisation_bypass enable row level security;
revoke all on table private.anonymisation_bypass from public, anon, authenticated, service_role;

create function private.anonymising_now(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.anonymisation_bypass as bypass
    where bypass.organization_id = p_organization_id
      and bypass.xact_id = pg_catalog.pg_current_xact_id()
  );
$$;

comment on function private.anonymising_now(uuid) is
  'True only inside the transaction in which private.anonymise_organization is working on this organization.';

-- 2. The write guard, with the row-based bypass ----------------------------------------------------

-- Body from 20261211013600_close_organization.sql. The only change: a closed organization is
-- also writable while private.anonymising_now says so.
create or replace function private.refuse_write_when_org_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The row as it was (an update must not move a closed organization's row away) and
  -- the row as it will be.
  if tg_op in ('UPDATE', 'DELETE') then
    if private.organization_closed(old.organization_id)
      and not private.anonymising_now(old.organization_id)
    then
      raise exception using errcode = '55000', message = 'organization_closed';
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if private.organization_closed(new.organization_id)
      and not private.anonymising_now(new.organization_id)
    then
      raise exception using errcode = '55000', message = 'organization_closed';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function private.refuse_write_when_org_closed() is
  'Before-row guard: refuses any write for a closed organization (55000 organization_closed), except inside the transaction in which private.anonymise_organization works on it (private.anonymising_now).';

-- Body from 20261211013600_close_organization.sql, with the same one change.
create or replace function private.refuse_organization_change_when_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.closed_at is not null and not private.anonymising_now(old.id) then
    raise exception using errcode = '55000', message = 'organization_closed';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function private.refuse_organization_change_when_closed() is
  'Before-row guard on organizations: a closed organization row is read-only, except for the anonymise job''s own transaction. Closing itself (closed_at null -> set) passes.';

-- Body from 20261211013600_close_organization.sql. The only change: an organization that was
-- anonymised is no longer on the work list.
create or replace function private.closed_organizations_past_grace(p_now timestamptz default pg_catalog.clock_timestamp())
returns table (organization_id uuid, closed_at timestamptz, grace_ended_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select organization.id, organization.closed_at, private.closed_grace_ends_at(organization.closed_at)
  from public.organizations as organization
  where organization.closed_at is not null
    and organization.anonymised_at is null
    and private.closed_grace_ends_at(organization.closed_at) <= p_now
  order by organization.closed_at, organization.id;
$$;

comment on function private.closed_organizations_past_grace(timestamptz) is
  'Closed organizations whose 30-day grace period has ended and that are not anonymised yet: the work list of the nightly anonymise job (private.run_org_anonymisation).';

-- 3. One person's identity, shared by retention and the organization job ------------------------------

-- Releases a login from one organization: deletes the membership and, when the login then has
-- no membership anywhere (and no other organization's invitation still points at it), the
-- auth user itself. Body taken from private.anonymise_employee (20260929170000_gdpr_fixes.sql).
-- Changes: it also copes with a missing login, an invitation of another organization that
-- is closed (write guard) is not touched (its login is then kept instead of failing the run),
-- and the login's GoTrue audit rows (auth.audit_log_entries: e-mail, IP address) and open
-- sign-in flows (auth.flow_state) are deleted with it. Returns true when the auth user was deleted.
create function private._release_login(p_organization_id uuid, p_user_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
  v_email text;
begin
  if p_user_id is null then
    return false;
  end if;

  -- Serialises with a concurrent membership insert for this login (its
  -- foreign key check takes a share lock on the same row).
  perform 1
  from auth.users as auth_user
  where auth_user.id = p_user_id
  for update;

  delete from public.memberships as member
  where member.organization_id = p_organization_id
    and member.user_id = p_user_id;

  if exists (select 1 from public.memberships as member where member.user_id = p_user_id) then
    return false;
  end if;

  update public.invitations as invitation
  set user_id = null
  where invitation.user_id = p_user_id
    and invitation.status in ('revoked', 'anonymised')
    and not (
      private.organization_closed(invitation.organization_id)
      and not private.anonymising_now(invitation.organization_id)
    );

  -- A closed organization we may not write into still holds the login: keep it.
  if exists (select 1 from public.invitations as invitation where invitation.user_id = p_user_id) then
    return false;
  end if;

  select auth_user.email
  into v_email
  from auth.users as auth_user
  where auth_user.id = p_user_id;

  delete from auth.users as auth_user
  where auth_user.id = p_user_id;
  get diagnostics v_deleted = row_count;

  -- GoTrue's own audit trail holds the e-mail (actor_username) and IP address of this login's
  -- sign-ins. Matched on the login id, and on the e-mail when the id is not in the payload.
  -- Skipped where the table does not exist (the audit log can be switched off in GoTrue).
  if v_deleted > 0 and pg_catalog.to_regclass('auth.audit_log_entries') is not null then
    delete from auth.audit_log_entries as entry
    where entry.payload ->> 'actor_id' = p_user_id::text
      or entry.payload -> 'traits' ->> 'user_id' = p_user_id::text
      or (v_email is not null and entry.payload ->> 'actor_username' = v_email);
  end if;

  -- Half-finished PKCE sign-ins (GoTrue's auth.flow_state): they carry the login id and tokens
  -- but no foreign key, so they would outlive the login.
  if v_deleted > 0 and pg_catalog.to_regclass('auth.flow_state') is not null then
    delete from auth.flow_state as flow
    where flow.user_id = p_user_id;
  end if;

  return v_deleted > 0;
end;
$$;

comment on function private._release_login(uuid, uuid) is
  'Removes a login from one organization; deletes the auth user when nothing else holds it. Granted to no role.';

-- The identity-scrubbing body of private.anonymise_employee (20260929170000_gdpr_fixes.sql),
-- without its checks: the caller decides whether the person may be anonymised (retention: the
-- 5-year floor and recent facts; closed organization: grace over). Name and code, the login
-- link, free-text correction reasons and notes, the PIN, the invitation e-mails and the
-- login. Module data goes through the trigger on employees.anonymised_at.
-- p_left_at only fills a missing left_at (the closing date): a person who never left is
-- marked as having left, because an anonymised person is always a former one
-- (employees_anonymised_check). Returns true when the auth user was deleted.
create function private._scrub_employee_identity(p_employee_id uuid, p_left_at date default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_user_id uuid;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if not found then
    return false;
  end if;

  v_user_id := v_employee.user_id;

  update public.employees as employee
  set display_name = 'Voormalig medewerker '
        || pg_catalog.encode(extensions.gen_random_bytes(3), 'hex'),
      employee_code = null,
      user_id = null,
      active = false,
      left_at = coalesce(employee.left_at, p_left_at),
      anonymised_at = pg_catalog.clock_timestamp()
  where employee.id = v_employee.id;

  perform pg_catalog.set_config('cloxa.anonymising', 'on', true);
  update public.correction_requests as request
  set reason = null,
      decision_note = null
  where request.organization_id = v_employee.organization_id
    and request.employee_id = v_employee.id
    and (request.reason is not null or request.decision_note is not null);
  perform pg_catalog.set_config('cloxa.anonymising', '', true);

  delete from public.employee_pins as pin
  where pin.organization_id = v_employee.organization_id
    and pin.employee_id = v_employee.id;

  update public.invitations as invitation
  set status = 'anonymised',
      email = invitation.id::text || '@anoniem.invalid',
      user_id = null,
      membership_id = null
  where invitation.organization_id = v_employee.organization_id
    and invitation.employee_id = v_employee.id;

  return private._release_login(v_employee.organization_id, v_user_id);
end;
$$;

comment on function private._scrub_employee_identity(uuid, date) is
  'Removes one person''s identity (see the migration header). No checks: callers decide. Granted to no role.';

-- Body from 20260929170000_gdpr_fixes.sql with every check kept; only the scrubbing moved
-- into private._scrub_employee_identity. Behaviour for retention is unchanged.
create or replace function private.anonymise_employee(p_employee_id uuid, p_cutoff date)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_timezone text;
  v_floor date;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if not found or p_cutoff is null then
    return false;
  end if;

  -- Hard floor: never within 5 years, whatever the caller passed.
  v_floor := (private.org_today(v_employee.organization_id) - interval '5 years')::date;
  if p_cutoff > v_floor then
    return false;
  end if;

  if v_employee.anonymised_at is not null
    or v_employee.active
    or v_employee.left_at is null
    or v_employee.left_at >= p_cutoff
  then
    return false;
  end if;

  select organization.timezone
  into v_timezone
  from public.organizations as organization
  where organization.id = v_employee.organization_id;

  if private.has_facts_since(
    v_employee.organization_id,
    v_employee.id,
    p_cutoff::timestamp at time zone v_timezone
  ) then
    return false;
  end if;

  perform private._scrub_employee_identity(v_employee.id);

  return true;
end;
$$;

-- 4. Anonymising an organization -------------------------------------------------------------------------

create function private.anonymise_organization(
  p_organization_id uuid,
  p_now timestamptz default pg_catalog.clock_timestamp()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organization public.organizations;
  v_left_at date;
  v_device_id uuid;
  v_employee_id uuid;
  v_user uuid;
  v_users uuid[];
  v_suspended integer;
  v_devices integer;
  v_codes integer;
  v_invitations integer;
  v_employees integer := 0;
  v_logins integer := 0;
  v_sessions integer := 0;
  v_sites integer;
  v_modules integer;
  v_exports integer;
  v_requests integer;
begin
  if p_organization_id is null or p_now is null then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- NO KEY UPDATE, like closing: every audit insert takes a KEY SHARE on this row.
  select organization.*
  into v_organization
  from public.organizations as organization
  where organization.id = p_organization_id
  for no key update;

  if not found then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  if v_organization.closed_at is null then
    raise exception using errcode = '55000', message = 'not_closed';
  end if;

  -- Safe to run again: a second run (or a concurrent one that waited for the lock) finds
  -- the work done and changes nothing, not even the audit log.
  if v_organization.anonymised_at is not null then
    return pg_catalog.jsonb_build_object('already_anonymised', true);
  end if;

  if private.closed_grace_ends_at(v_organization.closed_at) > p_now then
    raise exception using errcode = '55000', message = 'grace_not_over';
  end if;

  -- From here on the P36 guard lets this transaction write into the organization. The row is
  -- removed again before returning; if anything fails, everything including this row rolls back.
  insert into private.anonymisation_bypass (organization_id, xact_id)
  values (p_organization_id, pg_catalog.pg_current_xact_id())
  on conflict (organization_id) do update set xact_id = excluded.xact_id;

  v_left_at := (v_organization.closed_at at time zone v_organization.timezone)::date;

  -- 1. Kiosks: the per-device PIN lock (1007) first, then the device rows. Closing already
  -- revoked the secrets; the names are free text.
  for v_device_id in
    select device.id
    from public.kiosk_devices as device
    where device.organization_id = p_organization_id
    order by device.id
  loop
    perform pg_catalog.pg_advisory_xact_lock(1007, pg_catalog.hashtext(v_device_id::text));
  end loop;

  update public.kiosk_devices as device
  set name = 'Kiosk ' || pg_catalog.left(device.id::text, 8),
      status = 'revoked',
      secret_hash = null,
      paused_until = null
  where device.organization_id = p_organization_id;
  get diagnostics v_devices = row_count;

  delete from private.kiosk_pairing_codes as code
  where code.organization_id = p_organization_id;
  get diagnostics v_codes = row_count;

  -- Every login that touches this organization: through a membership, or only through an
  -- invitation (closing removes an invited membership but leaves invitations.user_id). Taken
  -- before the invitations lose their link.
  select coalesce(pg_catalog.array_agg(distinct linked.user_id order by linked.user_id), '{}'::uuid[])
  into v_users
  from (
    select member.user_id
    from public.memberships as member
    where member.organization_id = p_organization_id
    union
    select invitation.user_id
    from public.invitations as invitation
    where invitation.organization_id = p_organization_id
      and invitation.user_id is not null
  ) as linked;

  -- 2. Invitations: the e-mail and the link to a login go, role and dates stay.
  update public.invitations as invitation
  set status = 'anonymised',
      email = invitation.id::text || '@anoniem.invalid',
      user_id = null,
      membership_id = null
  where invitation.organization_id = p_organization_id
    and (invitation.status <> 'anonymised' or invitation.user_id is not null or invitation.membership_id is not null);
  get diagnostics v_invitations = row_count;

  -- 3. Access: nobody keeps read or export. Every membership is suspended; it is removed
  -- below together with the person (or login).
  update public.memberships as member
  set status = 'suspended'
  where member.organization_id = p_organization_id
    and member.status <> 'suspended';
  get diagnostics v_suspended = row_count;

  -- 4. Every person, including active ones and the owner's own record: the employee rows
  -- (locked in id order) lose their identity.
  for v_employee_id in
    select employee.id
    from public.employees as employee
    where employee.organization_id = p_organization_id
      and employee.anonymised_at is null
    order by employee.id
    for update
  loop
    if private._scrub_employee_identity(v_employee_id, v_left_at) then
      v_logins := v_logins + 1;
    end if;
    v_employees := v_employees + 1;
  end loop;

  -- 5. A membership without an employee row (and logins the scrub kept) go the same way.
  foreach v_user in array v_users loop
    if private._release_login(p_organization_id, v_user) then
      v_logins := v_logins + 1;
    end if;
  end loop;

  -- A login that survives (it works in another organization, or an invitation elsewhere still
  -- points at it) is signed out unless it is active somewhere else.
  foreach v_user in array v_users loop
    if exists (select 1 from auth.users as auth_user where auth_user.id = v_user)
      and not exists (
        select 1
        from public.memberships as other
        where other.user_id = v_user
          and other.status = 'active'
      )
    then
      v_sessions := v_sessions + private.revoke_all_sessions(v_user);
    end if;
  end loop;

  -- 6. Names and addresses of places, module settings (free text), signed exports (they hold
  -- names) and the contact person of the pilot request.
  update public.sites as site
  set name = 'Locatie ' || pg_catalog.left(site.id::text, 8),
      address = null
  where site.organization_id = p_organization_id;
  get diagnostics v_sites = row_count;

  update public.org_modules as org_module
  set config = '{}'::jsonb
  where org_module.organization_id = p_organization_id
    and org_module.config <> '{}'::jsonb;
  get diagnostics v_modules = row_count;

  -- Exports are append-only; the retention job's own transaction-local flag allows the
  -- delete, as in private.purge_org_exports. API roles hold no DELETE on the table.
  perform pg_catalog.set_config('cloxa.purging_exports', 'on', true);
  delete from public.exports as stored
  where stored.organization_id = p_organization_id;
  get diagnostics v_exports = row_count;
  perform pg_catalog.set_config('cloxa.purging_exports', '', true);

  delete from private.pilot_requests as request
  where request.organization_id = p_organization_id;
  get diagnostics v_requests = row_count;

  -- 7. The organization itself.
  update public.organizations as organization
  set name = 'Geanonimiseerde organisatie ' || pg_catalog.left(organization.id::text, 8),
      anonymised_at = pg_catalog.clock_timestamp()
  where organization.id = p_organization_id;

  -- 8. ONE audit row, counts only.
  perform private.write_audit(
    p_organization_id,
    'organization.anonymised',
    'organization',
    p_organization_id,
    pg_catalog.jsonb_build_object(
      'employees_anonymised', v_employees,
      'memberships_suspended', v_suspended,
      'logins_deleted', v_logins,
      'sessions_revoked', v_sessions,
      'invitations_anonymised', v_invitations,
      'devices_scrubbed', v_devices,
      'pairing_codes_deleted', v_codes,
      'sites_scrubbed', v_sites,
      'module_configs_cleared', v_modules,
      'exports_deleted', v_exports,
      'pilot_requests_deleted', v_requests
    )
  );

  delete from private.anonymisation_bypass as bypass
  where bypass.organization_id = p_organization_id;

  return pg_catalog.jsonb_build_object(
    'already_anonymised', false,
    'employees_anonymised', v_employees,
    'memberships_suspended', v_suspended,
    'logins_deleted', v_logins,
    'sessions_revoked', v_sessions,
    'invitations_anonymised', v_invitations,
    'devices_scrubbed', v_devices,
    'pairing_codes_deleted', v_codes,
    'sites_scrubbed', v_sites,
    'module_configs_cleared', v_modules,
    'exports_deleted', v_exports,
    'pilot_requests_deleted', v_requests
  );
end;
$$;

comment on function private.anonymise_organization(uuid, timestamptz) is
  'Anonymises one closed organization whose 30-day grace period is over (see the migration header). Idempotent. p_now exists for tests; the nightly job passes the clock. Granted to no role.';

-- 5. The nightly job -----------------------------------------------------------------------------

-- A few organizations per night: each one is its own subtransaction (a failure rolls back that
-- organization only, and its bypass row with it), and its locks are released with the whole
-- run, so the batch stays small.
create function private.run_org_anonymisation(p_now timestamptz default pg_catalog.clock_timestamp())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org record;
  v_done integer := 0;
  v_failed integer := 0;
begin
  for v_org in
    select past.organization_id
    from private.closed_organizations_past_grace(p_now) as past
    -- Organizations that failed before go last, so one broken organization cannot starve the rest.
    order by (
        select pg_catalog.max(log.created_at)
        from public.audit_log as log
        where log.organization_id = past.organization_id
          and log.action = 'organization.anonymise_failed'
      ) nulls first,
      past.closed_at, past.organization_id
    limit 10
  loop
    begin
      perform private.anonymise_organization(v_org.organization_id, p_now);
      v_done := v_done + 1;
    exception when others then
      v_failed := v_failed + 1;
      -- The SQLSTATE only: messages can quote row values.
      raise warning 'run_org_anonymisation: organization % failed (SQLSTATE %)', v_org.organization_id, sqlstate;
      begin
        perform private.write_audit(
          v_org.organization_id,
          'organization.anonymise_failed',
          'organization',
          v_org.organization_id,
          pg_catalog.jsonb_build_object('errors', 1)
        );
      exception when others then
        raise warning 'run_org_anonymisation: could not audit the failure for organization %', v_org.organization_id;
      end;
    end;
  end loop;

  return pg_catalog.jsonb_build_object('organizations_anonymised', v_done, 'organizations_failed', v_failed);
end;
$$;

comment on function private.run_org_anonymisation(timestamptz) is
  'Nightly job (pg_cron): anonymises closed organizations past their 30-day grace period, at most ten per run. Granted to no role.';

-- 6. Operator status ---------------------------------------------------------------------------------

create function public.rpc_admin_organization_status(p_org uuid)
returns table (
  organization_id uuid,
  name text,
  state text,
  closed_at timestamptz,
  grace_ends_at timestamptz,
  anonymised_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    organization.id,
    organization.name,
    case
      when organization.anonymised_at is not null then 'anonymised'
      when organization.closed_at is not null then 'closed'
      else 'open'
    end,
    organization.closed_at,
    case when organization.closed_at is not null then private.closed_grace_ends_at(organization.closed_at) end,
    organization.anonymised_at
  from public.organizations as organization
  where organization.id = p_org;
$$;

comment on function public.rpc_admin_organization_status(uuid) is
  'service_role only: open, closed or anonymised, with the dates. No row for an unknown id.';

-- Grants ------------------------------------------------------------------------------------------

revoke all on function private.anonymising_now(uuid) from public, anon, authenticated, service_role;
revoke all on function private._release_login(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private._scrub_employee_identity(uuid, date) from public, anon, authenticated, service_role;
revoke all on function private.anonymise_organization(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.run_org_anonymisation(timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_organization_status(uuid) from public, anon, authenticated, service_role;

grant execute on function public.rpc_admin_organization_status(uuid) to service_role;

-- 7. Schedule -------------------------------------------------------------------------------------------

-- pg_cron runs in UTC: 01:45 UTC is 02:45 in Brussels in winter and 03:45 in summer, after
-- the retention job (01:15 UTC, which skips closed organizations) and before the integrity
-- check (02:30 UTC), so the check sees the chains after this night's anonymising. Same guard
-- as the other jobs: where pg_cron is unavailable the migration still applies. The job runs
-- as the migration owner (postgres). cron.schedule with an existing name updates that job.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: private.run_org_anonymisation() is not scheduled';
    return;
  end if;

  begin
    create extension if not exists pg_cron with schema pg_catalog;
    execute $job$
      select cron.schedule('cloxa-anonymise-closed', '45 1 * * *', 'select private.run_org_anonymisation()')
    $job$;
  exception when others then
    raise notice 'pg_cron could not be enabled (%): private.run_org_anonymisation() is not scheduled', sqlerrm;
  end;
end;
$$;
