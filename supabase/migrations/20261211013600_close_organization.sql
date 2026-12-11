-- P36: close an organization at the end of a customer's service (ADR 018).
--
-- The operator closes an organization with `pnpm ops close-org` (service_role only).
-- From then on nobody clocks, kiosks stop, nothing new is invited or changed. Owners
-- and admins stay active and keep READ + EXPORT access for a grace period of 30
-- days to take their signed export; P37 anonymises after that.
--
-- 1. organizations.closed_at / closed_by: the marker, and the hook for P37
--    (private.closed_organizations_past_grace).
-- 2. A write guard on every tenant table that clocking, inviting, correcting or
--    configuring touches: any insert, update or delete for a closed organization is
--    refused (55000 organization_closed). It sits on the tables, not in the RPCs, so
--    it also covers functions that are added later. audit_log, exports and the
--    private chain/rate-limit tables are deliberately NOT guarded: exporting is
--    audited, and that is exactly what an owner does in the grace period.
-- 3. private.close_organization: closes open invitations, suspends every membership
--    except active owners/admins, ends the sessions of logins that now have no
--    active membership anywhere, revokes kiosk devices and pairing codes, sets
--    closed_at, writes ONE audit row. The guard is armed last (closed_at), so the
--    function can do its own work first.
-- 4. rpc_my_closed_organizations: lets a suspended employee see a calm "closed"
--    message (RLS hides the organization from them).
--
-- No clock, kiosk or correction function is redefined: suspended memberships and
-- revoked devices already make them refuse, and the guard is the safety net.

-- 1. Columns --------------------------------------------------------------------------------

alter table public.organizations
  add column closed_at timestamptz,
  add column closed_by text;

alter table public.organizations
  add constraint organizations_closed_check check (
    (closed_at is null) = (closed_by is null)
    and (closed_by is null or char_length(btrim(closed_by)) between 1 and 100)
  );

comment on column public.organizations.closed_at is
  'Set by the operator (pnpm ops close-org) when the service ends. Everything is read-only from then on; owner/admin keep read + export for 30 days, then P37 anonymises. Never unset by any function.';
comment on column public.organizations.closed_by is
  'Operator label given at closing (never a customer login).';

create index organizations_closed_at_idx on public.organizations (closed_at) where closed_at is not null;

-- 2. Helpers ----------------------------------------------------------------------------------

create function private.organization_closed(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organizations as organization
    where organization.id = p_organization_id
      and organization.closed_at is not null
  );
$$;

comment on function private.organization_closed(uuid) is
  'True when the organization has been closed by the operator.';

-- 30 days, counted in UTC so the answer does not depend on the session time zone.
create function private.closed_grace_ends_at(p_closed_at timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select ((p_closed_at at time zone 'UTC') + interval '30 days') at time zone 'UTC';
$$;

comment on function private.closed_grace_ends_at(timestamptz) is
  'End of the 30-day read + export period after closing. Keep in sync with CLOSED_ORGANIZATION_GRACE_DAYS in packages/db.';

-- Hook for P37 (the anonymise job): closed organizations whose grace period is over.
create function private.closed_organizations_past_grace(p_now timestamptz default pg_catalog.clock_timestamp())
returns table (organization_id uuid, closed_at timestamptz, grace_ended_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select organization.id, organization.closed_at, private.closed_grace_ends_at(organization.closed_at)
  from public.organizations as organization
  where organization.closed_at is not null
    and private.closed_grace_ends_at(organization.closed_at) <= p_now
  order by organization.closed_at, organization.id;
$$;

comment on function private.closed_organizations_past_grace(timestamptz) is
  'Closed organizations whose 30-day grace period has ended: the work list of the anonymise job (P37). It must also suspend the remaining owner/admin memberships.';

-- 3. The write guard --------------------------------------------------------------------------

-- Row trigger for every table that has an organization_id. The organization is read
-- without a lock on purpose: a clock write racing the closing transaction may still
-- land just before it commits (it is then simply part of the closed record), and a
-- lock here would add a deadlock path between clocking and closing.
--
-- P37: an anonymise job needs to write into closed organizations. It replaces this
-- function with one that also lets its own job through, using a row only that job
-- can write (never a GUC a caller could set).
create function private.refuse_write_when_org_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The row as it was (an update must not move a closed organization's row away) and
  -- the row as it will be.
  if tg_op in ('UPDATE', 'DELETE') then
    if private.organization_closed(old.organization_id) then
      raise exception using errcode = '55000', message = 'organization_closed';
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if private.organization_closed(new.organization_id) then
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
  'Before-row guard: refuses any write for a closed organization (55000 organization_closed).';

-- The organization row itself: once closed, nothing about it changes (not even the
-- marker), so settings and names stay as they were.
create function private.refuse_organization_change_when_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.closed_at is not null then
    raise exception using errcode = '55000', message = 'organization_closed';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function private.refuse_organization_change_when_closed() is
  'Before-row guard on organizations: a closed organization row is read-only. Closing itself (closed_at null -> set) passes.';

-- The "a_" prefix makes these fire before the hash-chain and updated_at triggers
-- (triggers run in name order), so a refused write takes no chain lock.
create trigger a_refuse_when_org_closed before insert or update or delete on public.organizations
  for each row execute function private.refuse_organization_change_when_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.sites
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.memberships
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.employees
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.site_assignments
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.clock_events
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.schedules
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.correction_requests
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.invitations
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.kiosk_devices
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on private.kiosk_pairing_codes
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.employee_pins
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.org_modules
  for each row execute function private.refuse_write_when_org_closed();
create trigger a_refuse_when_org_closed before insert or update or delete on public.employee_module_data
  for each row execute function private.refuse_write_when_org_closed();

-- 4. What closing would do (dry run) ----------------------------------------------------------

-- A membership still waiting on an open invitation: closing the invitation removes
-- it, so it is neither suspended nor counted as a login to sign out.
create function private.has_open_invitation(p_organization_id uuid, p_membership_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.invitations as invitation
    where invitation.organization_id = p_organization_id
      and invitation.membership_id = p_membership_id
      and invitation.status in ('pending', 'linked')
  );
$$;

-- Counts only, never names. "to suspend" = every membership that is not an active
-- owner/admin. "logins to sign out" = those people who have no active membership in
-- any other organization.
create function private.close_organization_preview(p_organization_id uuid)
returns table (
  organization_id uuid,
  name text,
  closed_at timestamptz,
  employees integer,
  memberships_to_suspend integer,
  owners_admins_kept integer,
  devices_to_revoke integer,
  pairing_codes integer,
  invitations_open integer,
  open_shifts integer,
  logins_to_sign_out integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    organization.id,
    organization.name,
    organization.closed_at,
    (select pg_catalog.count(*)::integer from public.employees as employee
      where employee.organization_id = organization.id),
    (select pg_catalog.count(*)::integer from public.memberships as member
      where member.organization_id = organization.id
        and member.status <> 'suspended'
        and not (member.role in ('owner', 'admin') and member.status = 'active')
        and not private.has_open_invitation(member.organization_id, member.id)),
    (select pg_catalog.count(*)::integer from public.memberships as member
      where member.organization_id = organization.id
        and member.status = 'active'
        and member.role in ('owner', 'admin')),
    (select pg_catalog.count(*)::integer from public.kiosk_devices as device
      where device.organization_id = organization.id and device.status = 'active'),
    (select pg_catalog.count(*)::integer from private.kiosk_pairing_codes as code
      where code.organization_id = organization.id),
    (select pg_catalog.count(*)::integer from public.invitations as invitation
      where invitation.organization_id = organization.id and invitation.status in ('pending', 'linked')),
    (select pg_catalog.count(*)::integer from public.employees as employee
      where employee.organization_id = organization.id
        and private.clock_state_after((private.last_effective_event(employee.organization_id, employee.id)).type) <> 'off'),
    (select pg_catalog.count(distinct member.user_id)::integer from public.memberships as member
      where member.organization_id = organization.id
        and member.status <> 'suspended'
        and not (member.role in ('owner', 'admin') and member.status = 'active')
        and not private.has_open_invitation(member.organization_id, member.id)
        and not exists (
          select 1
          from public.memberships as other
          where other.user_id = member.user_id
            and other.organization_id <> organization.id
            and other.status = 'active'
        ))
  from public.organizations as organization
  where organization.id = p_organization_id;
$$;

comment on function private.close_organization_preview(uuid) is
  'Operator dry run: what closing the organization would touch (counts only).';

-- 5. Closing ---------------------------------------------------------------------------------

create function private.close_organization(
  p_organization_id uuid,
  p_expected_name text,
  p_closed_by text
)
returns table (
  closed_at timestamptz,
  grace_ends_at timestamptz,
  memberships_suspended integer,
  owners_admins_kept integer,
  devices_revoked integer,
  pairing_codes_deleted integer,
  invitations_closed integer,
  sessions_revoked integer,
  open_shifts integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_organization public.organizations;
  v_invitation public.invitations;
  v_by text := pg_catalog.btrim(p_closed_by);
  v_users uuid[];
  v_user uuid;
  v_closed_at timestamptz;
  v_suspended integer;
  v_kept integer;
  v_devices integer;
  v_codes integer;
  v_invitations integer := 0;
  v_sessions integer := 0;
  v_open_shifts integer;
begin
  if p_organization_id is null
    or p_expected_name is null
    or v_by is null
    or pg_catalog.char_length(v_by) not between 1 and 100
  then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- NO KEY UPDATE, not UPDATE: every audit and clock insert takes a KEY SHARE on this
  -- row through its foreign key, which a plain FOR UPDATE would conflict with.
  select organization.*
  into v_organization
  from public.organizations as organization
  where organization.id = p_organization_id
  for no key update;

  if not found then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  if v_organization.closed_at is not null then
    raise exception using errcode = '55000', message = 'already_closed';
  end if;

  -- The operator types the name back; the database checks it again.
  if pg_catalog.btrim(v_organization.name) <> pg_catalog.btrim(p_expected_name) then
    raise exception using errcode = '22023', message = 'name_mismatch';
  end if;

  -- Counted for the report; nothing is closed on anyone's behalf.
  select pg_catalog.count(*)::integer
  into v_open_shifts
  from public.employees as employee
  where employee.organization_id = p_organization_id
    and private.clock_state_after((private.last_effective_event(employee.organization_id, employee.id)).type) <> 'off';

  -- Lock order (the kiosk path takes device row -> 1003 -> 1002 -> 1001 -> org key
  -- share): all row locks first (devices, memberships), then whatever writes audit
  -- rows, so closing never waits on a lock a clock call holds while it waits on us.

  -- 1. Kiosks stop: the secret goes, so every kiosk call answers device_unknown.
  update public.kiosk_devices as device
  set status = 'revoked', secret_hash = null, paused_until = null
  where device.organization_id = p_organization_id
    and device.status = 'active';
  get diagnostics v_devices = row_count;

  -- 2.
  delete from private.kiosk_pairing_codes as code
  where code.organization_id = p_organization_id;
  get diagnostics v_codes = row_count;

  -- 3. Everyone but the active owners and admins. A membership still waiting on an
  -- open invitation is left for step 4, which removes it with the invitation.
  with changed as (
    update public.memberships as member
    set status = 'suspended'
    where member.organization_id = p_organization_id
      and member.status <> 'suspended'
      and not (member.role in ('owner', 'admin') and member.status = 'active')
      and not private.has_open_invitation(member.organization_id, member.id)
    returning member.user_id
  )
  select coalesce(pg_catalog.array_agg(changed.user_id), '{}'::uuid[]), pg_catalog.count(*)::integer
  into v_users, v_suspended
  from changed;

  select pg_catalog.count(*)::integer
  into v_kept
  from public.memberships as member
  where member.organization_id = p_organization_id
    and member.status = 'active';

  -- 4. Close the open invitations (each writes member.invitation_revoked).
  for v_invitation in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = p_organization_id
      and invitation.status in ('pending', 'linked')
    order by invitation.created_at, invitation.id
    for update
  loop
    perform private.close_invitation(v_invitation, 'organization_closed');
    v_invitations := v_invitations + 1;
  end loop;

  -- 5. Sessions belong to the login (P21): only a login with no active membership left
  -- anywhere is signed out. Someone who also works elsewhere keeps their session.
  foreach v_user in array v_users loop
    if not exists (
      select 1
      from public.memberships as other
      where other.user_id = v_user
        and other.status = 'active'
    ) then
      v_sessions := v_sessions + private.revoke_all_sessions(v_user);
    end if;
  end loop;

  -- 6. Arms the write guard. Last, so everything above could still be written.
  v_closed_at := pg_catalog.clock_timestamp();
  update public.organizations as organization
  set closed_at = v_closed_at, closed_by = v_by
  where organization.id = p_organization_id;

  -- 7.
  perform private.write_audit(
    p_organization_id,
    'organization.closed',
    'organization',
    p_organization_id,
    pg_catalog.jsonb_build_object(
      'memberships_suspended', v_suspended,
      'owners_admins_kept', v_kept,
      'devices_revoked', v_devices,
      'pairing_codes_deleted', v_codes,
      'invitations_closed', v_invitations,
      'sessions_revoked', v_sessions,
      'open_shifts', v_open_shifts,
      'grace_ends_at', private.closed_grace_ends_at(v_closed_at)
    )
  );

  return query select
    v_closed_at,
    private.closed_grace_ends_at(v_closed_at),
    v_suspended,
    v_kept,
    v_devices,
    v_codes,
    v_invitations,
    v_sessions,
    v_open_shifts;
end;
$$;

comment on function private.close_organization(uuid, text, text) is
  'Operator only (through rpc_admin_close_organization): closes the organization (see the migration header). Needs the exact organization name. One audit row; nothing is deleted.';

-- 6. A suspended employee's calm message -------------------------------------------------------

-- RLS hides a closed organization from the people it suspended, so a definer function
-- answers, for the caller only: which of their organizations closed, and when.
create function private.my_closed_organizations()
returns table (organization_name text, closed_at timestamptz, grace_ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select
    organization.name,
    organization.closed_at,
    private.closed_grace_ends_at(organization.closed_at)
  from public.memberships as member
  join public.organizations as organization on organization.id = member.organization_id
  where member.user_id = (select auth.uid())
    and member.status = 'suspended'
    and organization.closed_at is not null
  order by organization.closed_at desc, organization.id;
$$;

comment on function private.my_closed_organizations() is
  'Self: closed organizations where the caller was suspended by the closing (name and dates only).';

-- 7. Employees keep their own records (CLAUDE.md invariant) ---------------------------------------

-- Bodies from 20261211012100_offboarding_leavers.sql. The only change: besides active
-- members and leavers, a membership the closing suspended also counts, as long as the
-- person's record is not anonymised. Everything else is unchanged.
create or replace function private.my_data_export()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_row record;
  v_documents jsonb := '[]'::jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  for v_row in
    select employee.id, employee.organization_id
    from public.employees as employee
    join public.memberships as member
      on member.organization_id = employee.organization_id
     and member.user_id = employee.user_id
    where employee.user_id = v_user_id
      and (
        member.status = 'active'
        or (
          member.status = 'suspended'
          and employee.left_at is not null
          and employee.anonymised_at is null
        )
        or (
          member.status = 'suspended'
          and employee.anonymised_at is null
          and private.organization_closed(employee.organization_id)
        )
      )
    order by employee.organization_id
  loop
    perform private.write_audit(
      v_row.organization_id,
      'employee.self_data_exported',
      'employee',
      v_row.id,
      '{}'::jsonb
    );
    v_documents := v_documents || pg_catalog.jsonb_build_array(private.subject_document(v_row.id));
  end loop;

  if pg_catalog.jsonb_array_length(v_documents) = 0 then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  return pg_catalog.jsonb_build_object(
    'format', 'cloxa.my_data_export.v1',
    'generated_at', pg_catalog.clock_timestamp(),
    'user_id', v_user_id,
    'organizations', v_documents
  );
end;
$$;

create or replace function private.has_leaver_records()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employees as employee
    join public.memberships as member
      on member.organization_id = employee.organization_id
     and member.user_id = employee.user_id
    where employee.user_id = (select auth.uid())
      and member.status = 'suspended'
      and employee.anonymised_at is null
      and (employee.left_at is not null or private.organization_closed(employee.organization_id))
  );
$$;

-- 8. Retention skips closed organizations ---------------------------------------------------------

-- Body from 20260929200000_pilot_requests.sql. The only change: closed organizations are
-- left out of the loop. Their anonymising is P37's job; the write guard would otherwise
-- refuse each night and log organization.retention_failed.
create or replace function private.run_retention()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org record;
  v_employee record;
  v_cutoff date;
  v_anonymised integer;
  v_exports integer;
  v_total_anonymised integer := 0;
  v_total_exports integer := 0;
  v_failed integer := 0;
  v_requests integer;
begin
  -- Not tenant data, so it runs first and no organization can hold it up.
  v_requests := private.purge_pilot_requests();

  for v_org in
    select organization.id
    from public.organizations as organization
    where organization.closed_at is null
    order by organization.id
  loop
    -- One organization's failure is rolled back on its own and never stops the others.
    begin
      v_cutoff := (private.org_today(v_org.id)
        - pg_catalog.make_interval(years => private.retention_years(v_org.id)))::date;
      v_anonymised := 0;

      for v_employee in
        select employee.id
        from public.employees as employee
        where employee.organization_id = v_org.id
          and employee.anonymised_at is null
          and not employee.active
          and employee.left_at < v_cutoff
        order by employee.id
      loop
        if private.anonymise_employee(v_employee.id, v_cutoff) then
          v_anonymised := v_anonymised + 1;
        end if;
      end loop;

      v_exports := private.purge_org_exports(v_org.id, v_cutoff);

      if v_anonymised > 0 or v_exports > 0 then
        perform private.write_audit(
          v_org.id,
          'organization.retention_applied',
          'organization',
          v_org.id,
          pg_catalog.jsonb_build_object(
            'employees_anonymised', v_anonymised,
            'exports_purged', v_exports,
            'cutoff', v_cutoff
          )
        );
      end if;

      v_total_anonymised := v_total_anonymised + v_anonymised;
      v_total_exports := v_total_exports + v_exports;
    exception when others then
      v_failed := v_failed + 1;
      -- The SQLSTATE only: messages can quote row values.
      raise warning 'run_retention: organization % failed (SQLSTATE %)', v_org.id, sqlstate;
      begin
        perform private.write_audit(
          v_org.id,
          'organization.retention_failed',
          'organization',
          v_org.id,
          pg_catalog.jsonb_build_object('errors', 1)
        );
      exception when others then
        raise warning 'run_retention: could not audit the failure for organization %', v_org.id;
      end;
    end;
  end loop;

  return pg_catalog.jsonb_build_object(
    'employees_anonymised', v_total_anonymised,
    'exports_purged', v_total_exports,
    'pilot_requests_purged', v_requests,
    'organizations_failed', v_failed
  );
end;
$$;

-- Public wrappers ----------------------------------------------------------------------------

create function public.rpc_admin_close_organization_info(p_org uuid)
returns table (
  organization_id uuid,
  name text,
  closed_at timestamptz,
  employees integer,
  memberships_to_suspend integer,
  owners_admins_kept integer,
  devices_to_revoke integer,
  pairing_codes integer,
  invitations_open integer,
  open_shifts integer,
  logins_to_sign_out integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.close_organization_preview(p_org);
$$;

comment on function public.rpc_admin_close_organization_info(uuid) is
  'service_role only: what closing the organization would touch (counts, no names). No row for an unknown id.';

create function public.rpc_admin_close_organization(p_org uuid, p_expected_name text, p_closed_by text)
returns table (
  closed_at timestamptz,
  grace_ends_at timestamptz,
  memberships_suspended integer,
  owners_admins_kept integer,
  devices_revoked integer,
  pairing_codes_deleted integer,
  invitations_closed integer,
  sessions_revoked integer,
  open_shifts integer
)
language sql
volatile
security definer
set search_path = ''
as $$
  select * from private.close_organization(p_org, p_expected_name, p_closed_by);
$$;

comment on function public.rpc_admin_close_organization(uuid, text, text) is
  'service_role only: close an organization at the end of service. Needs its exact name.';

create function public.rpc_my_closed_organizations()
returns table (organization_name text, closed_at timestamptz, grace_ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.my_closed_organizations();
$$;

comment on function public.rpc_my_closed_organizations() is
  'Self: organizations that closed and suspended the caller (name and dates), for the "closed" notice.';

-- Grants --------------------------------------------------------------------------------------

revoke all on function private.organization_closed(uuid) from public, anon, authenticated, service_role;
revoke all on function private.closed_grace_ends_at(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.closed_organizations_past_grace(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.refuse_write_when_org_closed() from public, anon, authenticated, service_role;
revoke all on function private.refuse_organization_change_when_closed() from public, anon, authenticated, service_role;
revoke all on function private.has_open_invitation(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.close_organization_preview(uuid) from public, anon, authenticated, service_role;
revoke all on function private.close_organization(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function private.my_closed_organizations() from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_close_organization_info(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_close_organization(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_my_closed_organizations() from public, anon, authenticated, service_role;

grant execute on function public.rpc_admin_close_organization_info(uuid) to service_role;
grant execute on function public.rpc_admin_close_organization(uuid, text, text) to service_role;
grant execute on function public.rpc_my_closed_organizations() to authenticated;
