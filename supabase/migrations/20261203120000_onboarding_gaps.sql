-- Onboarding gaps (ADR 012).
--
-- 1. rpc_create_staff: staff without a login (kiosk-only workers).
-- 2. rpc_update_employee: fix a name or code, change sites.
-- 3. rpc_create_site / rpc_update_site: owners and admins manage locations;
--    a site is deactivated, never deleted.
-- 4. Invitations: rpc_resend_invitation, and a service_role-only lookup of the
--    auth user behind an open invitation (an e-mail that already has a login).
-- 5. Operator support for `pnpm ops reset-mfa`: end every session of a login
--    and audit it in each organization the person belongs to.
--
-- Advisory locks: 1012 (sites of one org) is taken first and never together
-- with another namespace except the usual order 1003 -> 1002 -> 1001 below it.
--   1012 site changes, per org
-- Lock order stays: kiosk 1007/1008 -> device -> employee 1003 -> clock chain
-- 1002 -> audit chain 1001.

-- Invitations: when the mail last went out (the resend cooldown) -------------------------

alter table public.invitations
  add column last_sent_at timestamptz not null default clock_timestamp();

comment on column public.invitations.last_sent_at is
  'When the invitation e-mail last went out (created, or resent); the resend cooldown reads it.';

-- Helpers -------------------------------------------------------------------------------

-- True while the employee's last effective event is a working or break state
-- at this site. Such a person must still be able to clock out there, and a
-- manager must still be able to correct the shift.
create function private.has_open_shift_at(p_organization_id uuid, p_employee_id uuid, p_site_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select last_event.site_id = p_site_id
      and private.clock_state_after(last_event.type) <> 'off'
    from private.last_effective_event(p_organization_id, p_employee_id) as last_event
    where last_event.id is not null
  ), false);
$$;

-- The shared name and code checks of create_staff and update_employee.
create function private.person_input_problem(p_display_name text, p_employee_code text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_display_name is null
    or pg_catalog.btrim(p_display_name) = ''
    or pg_catalog.char_length(pg_catalog.btrim(p_display_name)) > 200
    or (
      p_employee_code is not null
      and pg_catalog.btrim(p_employee_code) <> ''
      and pg_catalog.char_length(pg_catalog.btrim(p_employee_code)) > 64
    );
$$;

-- Requested site ids: distinct, at most 50, all active sites of the organization.
-- Raises invalid_input (null elements, too many) or invalid_site.
create function private.checked_site_ids(p_organization_id uuid, p_site_ids uuid[])
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_requested uuid[] := coalesce(p_site_ids, '{}');
  v_found uuid[];
begin
  if cardinality(v_requested) > 50 or pg_catalog.array_position(v_requested, null) is not null then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  select pg_catalog.array_agg(distinct site.id order by site.id)
  into v_found
  from pg_catalog.unnest(v_requested) as requested (site_id)
  join public.sites as site
    on site.id = requested.site_id
   and site.organization_id = p_organization_id
   and site.active;

  v_found := coalesce(v_found, '{}');

  if cardinality(v_found) <> (
    select pg_catalog.count(distinct requested.site_id)
    from pg_catalog.unnest(v_requested) as requested (site_id)
  ) then
    raise exception using errcode = '22023', message = 'invalid_site';
  end if;

  return v_found;
end;
$$;

-- 1. rpc_create_staff ---------------------------------------------------------------------

create function private.create_staff(
  p_org uuid,
  p_display_name text,
  p_employee_code text,
  p_site_ids uuid[]
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_membership public.memberships;
  v_user_id uuid := (select auth.uid());
  v_code text := nullif(pg_catalog.btrim(p_employee_code), '');
  v_site_ids uuid[];
  v_employee_id uuid;
begin
  v_membership := private.require_privileged(p_org);

  if private.person_input_problem(p_display_name, p_employee_code) then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  v_site_ids := private.checked_site_ids(p_org, p_site_ids);

  -- Someone who clocks on a kiosk needs a place to do it.
  if cardinality(v_site_ids) = 0 then
    raise exception using errcode = '22023', message = 'site_required';
  end if;

  -- A manager places people only on sites they manage, so the new person is
  -- inside their own scope.
  if v_membership.role = 'manager' and exists (
    select 1
    from pg_catalog.unnest(v_site_ids) as requested (site_id)
    where not exists (
      select 1
      from public.site_assignments as managed
      where managed.organization_id = p_org
        and managed.membership_id = v_membership.id
        and managed.site_id = requested.site_id
    )
  ) then
    raise exception using errcode = '42501', message = 'site_not_managed';
  end if;

  -- At most 60 per actor per hour (not serialised: concurrent calls by one
  -- actor may pass a few more).
  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.audit_log as recent
      where recent.organization_id = p_org
        and recent.actor_user_id = v_user_id
        and recent.action = 'employee.staff_created'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'staff_rate_limited';
  end if;

  if v_code is not null and exists (
    select 1
    from public.employees as other
    where other.organization_id = p_org
      and other.employee_code = v_code
  ) then
    raise exception using errcode = '23505', message = 'employee_code_in_use';
  end if;

  begin
    insert into public.employees (organization_id, display_name, employee_code)
    values (p_org, pg_catalog.btrim(p_display_name), v_code)
    returning id into v_employee_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'employee_code_in_use';
  end;

  insert into public.site_assignments (organization_id, site_id, employee_id)
  select p_org, requested.site_id, v_employee_id
  from pg_catalog.unnest(v_site_ids) as requested (site_id);

  perform private.write_audit(
    p_org,
    'employee.staff_created',
    'employee',
    v_employee_id,
    pg_catalog.jsonb_build_object('site_ids', pg_catalog.to_jsonb(v_site_ids))
  );

  return v_employee_id;
end;
$$;

-- 2. rpc_update_employee --------------------------------------------------------------------

-- Same hierarchy as private.set_employee_pin: a manager reaches employees (or
-- people without a login) they can see; only an owner touches an owner. Name,
-- code and sites only: role and statute are separate decisions.
--
-- Sites: the request names the active sites the person should clock at.
--  * Owners and admins: assignments on active sites become exactly this list.
--  * Managers: only managed sites change (the list must be non-empty and
--    managed); the person's other sites stay.
--  * Assignments on deactivated sites are never touched.
--  * A site cannot be removed while the person is clocked in there.
create function private.update_employee(
  p_employee_id uuid,
  p_display_name text,
  p_employee_code text,
  p_site_ids uuid[]
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_caller public.memberships;
  v_employee public.employees;
  v_target_role text;
  v_code text := nullif(pg_catalog.btrim(p_employee_code), '');
  v_name text := pg_catalog.btrim(p_display_name);
  v_site_ids uuid[];
  v_current uuid[];
  v_added uuid[];
  v_removed uuid[];
  v_changed text[] := '{}';
  v_site uuid;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_caller := private.require_privileged(v_employee.organization_id);

  if not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if v_employee.user_id is not null then
    select member.role
    into v_target_role
    from public.memberships as member
    where member.organization_id = v_employee.organization_id
      and member.user_id = v_employee.user_id;
  end if;

  if (v_caller.role = 'manager' and coalesce(v_target_role, 'employee') <> 'employee')
    or (v_target_role = 'owner' and v_caller.role <> 'owner')
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The employee lock, then the row: clocking at a site and changing the
  -- site list never interleave.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(p_employee_id::text));

  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if v_employee.anonymised_at is not null then
    raise exception using errcode = '22023', message = 'employee_anonymised';
  end if;
  if v_employee.left_at is not null then
    raise exception using errcode = '55000', message = 'employee_left';
  end if;
  if not v_employee.active then
    raise exception using errcode = '22023', message = 'employee_inactive';
  end if;

  if private.person_input_problem(p_display_name, p_employee_code) then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  v_site_ids := private.checked_site_ids(v_employee.organization_id, p_site_ids);

  if v_caller.role = 'manager' and (
    cardinality(v_site_ids) = 0
    or exists (
      select 1
      from pg_catalog.unnest(v_site_ids) as requested (site_id)
      where not exists (
        select 1
        from public.site_assignments as managed
        where managed.organization_id = v_employee.organization_id
          and managed.membership_id = v_caller.id
          and managed.site_id = requested.site_id
      )
    )
  ) then
    raise exception using errcode = '42501', message = 'site_not_managed';
  end if;

  if v_code is not null and exists (
    select 1
    from public.employees as other
    where other.organization_id = v_employee.organization_id
      and other.employee_code = v_code
      and other.id <> p_employee_id
  ) then
    raise exception using errcode = '23505', message = 'employee_code_in_use';
  end if;

  -- The person's assignments on active sites, limited for a manager to the
  -- sites they manage (the rest is out of their reach and stays).
  select coalesce(pg_catalog.array_agg(assignment.site_id order by assignment.site_id), '{}')
  into v_current
  from public.site_assignments as assignment
  join public.sites as site
    on site.organization_id = assignment.organization_id
   and site.id = assignment.site_id
   and site.active
  where assignment.organization_id = v_employee.organization_id
    and assignment.employee_id = p_employee_id
    and (
      v_caller.role <> 'manager'
      or exists (
        select 1
        from public.site_assignments as managed
        where managed.organization_id = v_employee.organization_id
          and managed.membership_id = v_caller.id
          and managed.site_id = assignment.site_id
      )
    );

  select coalesce(pg_catalog.array_agg(requested.site_id order by requested.site_id), '{}')
  into v_added
  from pg_catalog.unnest(v_site_ids) as requested (site_id)
  where requested.site_id <> all (v_current);

  select coalesce(pg_catalog.array_agg(existing.site_id order by existing.site_id), '{}')
  into v_removed
  from pg_catalog.unnest(v_current) as existing (site_id)
  where existing.site_id <> all (v_site_ids);

  foreach v_site in array v_removed loop
    if private.has_open_shift_at(v_employee.organization_id, p_employee_id, v_site) then
      raise exception using errcode = '55000', message = 'open_shift_at_site';
    end if;
  end loop;

  if v_employee.display_name is distinct from v_name then
    v_changed := v_changed || 'display_name';
  end if;
  if v_employee.employee_code is distinct from v_code then
    v_changed := v_changed || 'employee_code';
  end if;
  if cardinality(v_added) > 0 or cardinality(v_removed) > 0 then
    v_changed := v_changed || 'sites';
  end if;

  if cardinality(v_changed) = 0 then
    return;
  end if;

  update public.employees as employee
  set display_name = v_name,
      employee_code = v_code
  where employee.id = p_employee_id;

  delete from public.site_assignments as assignment
  where assignment.organization_id = v_employee.organization_id
    and assignment.employee_id = p_employee_id
    and assignment.site_id = any (v_removed);

  insert into public.site_assignments (organization_id, site_id, employee_id)
  select v_employee.organization_id, added.site_id, p_employee_id
  from pg_catalog.unnest(v_added) as added (site_id);

  -- IDs and field names only: no names or codes in the audit trail.
  perform private.write_audit(
    v_employee.organization_id,
    'employee.updated',
    'employee',
    p_employee_id,
    pg_catalog.jsonb_build_object(
      'changed', pg_catalog.to_jsonb(v_changed),
      'sites_added', pg_catalog.to_jsonb(v_added),
      'sites_removed', pg_catalog.to_jsonb(v_removed)
    )
  );
end;
$$;

-- 3. Sites -----------------------------------------------------------------------------------

-- A deactivated site keeps its assignments and kiosks (reactivating restores
-- them). While it is inactive nobody can clock there: the kiosk roster is
-- empty, PIN checks and rpc_clock refuse it, and new invitations, staff and
-- kiosks cannot use it. Hence it cannot be deactivated while someone is
-- clocked in there, nor when it is the organization's last active site.

create function private.create_site(p_org uuid, p_name text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text := pg_catalog.btrim(p_name);
  v_timezone text;
  v_site_id uuid;
begin
  perform private.require_kiosk_admin(p_org);

  if v_name is null or v_name = '' or pg_catalog.char_length(v_name) > 200 then
    raise exception using errcode = '22023', message = 'invalid_name';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(1012, pg_catalog.hashtext(p_org::text));

  if (
    select pg_catalog.count(*) from public.sites as site where site.organization_id = p_org
  ) >= 50 then
    raise exception using errcode = '54000', message = 'too_many_sites';
  end if;

  if exists (
    select 1
    from public.sites as site
    where site.organization_id = p_org
      and pg_catalog.lower(site.name) = pg_catalog.lower(v_name)
  ) then
    raise exception using errcode = '23505', message = 'site_name_in_use';
  end if;

  -- A new site starts in the organization's own timezone.
  select organization.timezone
  into v_timezone
  from public.organizations as organization
  where organization.id = p_org;

  insert into public.sites (organization_id, name, timezone)
  values (p_org, v_name, v_timezone)
  returning id into v_site_id;

  perform private.write_audit(p_org, 'site.created', 'site', v_site_id, '{}'::jsonb);

  return v_site_id;
end;
$$;

create function private.update_site(p_site_id uuid, p_name text, p_active boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_site public.sites;
  v_name text := pg_catalog.btrim(p_name);
  v_assigned record;
begin
  select site.*
  into v_site
  from public.sites as site
  where site.id = p_site_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  perform private.require_kiosk_admin(v_site.organization_id);

  if v_name is null or v_name = '' or pg_catalog.char_length(v_name) > 200 or p_active is null then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(1012, pg_catalog.hashtext(v_site.organization_id::text));

  select site.*
  into v_site
  from public.sites as site
  where site.id = p_site_id
  for update;

  if exists (
    select 1
    from public.sites as other
    where other.organization_id = v_site.organization_id
      and other.id <> p_site_id
      and pg_catalog.lower(other.name) = pg_catalog.lower(v_name)
  ) then
    raise exception using errcode = '23505', message = 'site_name_in_use';
  end if;

  if v_site.active and not p_active then
    if not exists (
      select 1
      from public.sites as other
      where other.organization_id = v_site.organization_id
        and other.id <> p_site_id
        and other.active
    ) then
      raise exception using errcode = '55000', message = 'last_active_site';
    end if;

    for v_assigned in
      select assignment.employee_id
      from public.site_assignments as assignment
      join public.employees as employee
        on employee.organization_id = assignment.organization_id
       and employee.id = assignment.employee_id
       and employee.active
      where assignment.organization_id = v_site.organization_id
        and assignment.site_id = p_site_id
    loop
      if private.has_open_shift_at(v_site.organization_id, v_assigned.employee_id, p_site_id) then
        raise exception using errcode = '55000', message = 'site_has_open_shifts';
      end if;
    end loop;
  end if;

  if v_site.name = v_name and v_site.active = p_active then
    return;
  end if;

  update public.sites as site
  set name = v_name,
      active = p_active
  where site.id = p_site_id;

  perform private.write_audit(
    v_site.organization_id,
    'site.updated',
    'site',
    p_site_id,
    pg_catalog.jsonb_build_object(
      'renamed', v_site.name <> v_name,
      'was_active', v_site.active,
      'active', p_active
    )
  );
end;
$$;

-- 4. Invitations: resend and the auth user behind an open invitation ----------------------------

-- Renews a still-open invitation (7 more days) and tells the caller where to
-- send it. Same scope as revoking: owners and admins any, a manager their own.
-- The mail itself goes out from the server (auth.admin, service role).
create function private.resend_invitation(p_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_invitation public.invitations;
  v_membership public.memberships;
  v_user_id uuid := (select auth.uid());
begin
  select invitation.*
  into v_invitation
  from public.invitations as invitation
  where invitation.id = p_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_invitation.organization_id);

  if v_membership.role not in ('owner', 'admin')
    and v_invitation.invited_by is distinct from v_user_id
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  select invitation.*
  into v_invitation
  from public.invitations as invitation
  where invitation.id = p_id
  for update;

  if v_invitation.status not in ('pending', 'linked') then
    raise exception using errcode = '55000', message = 'invitation_not_open';
  end if;

  if v_invitation.last_sent_at > pg_catalog.clock_timestamp() - interval '1 minute' then
    raise exception using errcode = '54000', message = 'resend_too_soon';
  end if;

  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.audit_log as recent
      where recent.organization_id = v_invitation.organization_id
        and recent.actor_user_id = v_user_id
        and recent.action = 'member.invitation_resent'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'resend_rate_limited';
  end if;

  update public.invitations as invitation
  set expires_at = pg_catalog.clock_timestamp() + interval '7 days',
      last_sent_at = pg_catalog.clock_timestamp()
  where invitation.id = p_id;

  perform private.write_audit(
    v_invitation.organization_id,
    'member.invitation_resent',
    'invitation',
    p_id,
    pg_catalog.jsonb_build_object('employee_id', v_invitation.employee_id)
  );

  return v_invitation.email;
end;
$$;

-- service_role: the id of the (not deleted) auth user whose e-mail is the one of an
-- open, unexpired invitation. Nothing else is looked up and no e-mail is accepted,
-- so this cannot enumerate accounts. GoTrue stores e-mails lowercased, which keeps
-- the lookup on the users e-mail index.
create function private.invited_auth_user_id(p_invitation_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select auth_user.id
  from public.invitations as invitation
  join auth.users as auth_user
    on auth_user.email = invitation.email
   and auth_user.deleted_at is null
  where invitation.id = p_invitation_id
    and invitation.status in ('pending', 'linked')
    and invitation.expires_at > pg_catalog.clock_timestamp()
  order by auth_user.created_at
  limit 1;
$$;

-- 5. Operator: after `pnpm ops reset-mfa` removed the factors ------------------------------------

-- service_role: ends every session of the login (they must sign in again, now
-- without a second factor) and writes one audit row per organization the person
-- belongs to. Returns the number of sessions ended.
create function private.admin_record_mfa_reset(p_user_id uuid, p_factors_removed integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sessions integer;
  v_member record;
begin
  if p_user_id is null
    or p_factors_removed is null
    or p_factors_removed < 0
    or not exists (select 1 from auth.users as auth_user where auth_user.id = p_user_id)
  then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  delete from auth.refresh_tokens as token
  where token.user_id = p_user_id::text;

  delete from auth.sessions as session
  where session.user_id = p_user_id;

  get diagnostics v_sessions = row_count;

  for v_member in
    select member.id, member.organization_id
    from public.memberships as member
    where member.user_id = p_user_id
    order by member.organization_id
  loop
    perform private.write_audit(
      v_member.organization_id,
      'auth.mfa_reset',
      'membership',
      v_member.id,
      pg_catalog.jsonb_build_object(
        'factors_removed', p_factors_removed,
        'sessions_revoked', v_sessions
      )
    );
  end loop;

  return v_sessions;
end;
$$;

-- The user id for an e-mail, for the operator (`pnpm ops`): null when unknown.
create function private.admin_auth_user_id(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select auth_user.id
  from auth.users as auth_user
  where auth_user.email = pg_catalog.lower(pg_catalog.btrim(p_email))
    and auth_user.deleted_at is null
  order by auth_user.created_at
  limit 1;
$$;

-- Public wrappers -------------------------------------------------------------------------------

create function public.rpc_create_staff(
  p_org uuid,
  p_display_name text,
  p_employee_code text default null,
  p_site_ids uuid[] default '{}'
)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select private.create_staff(p_org, p_display_name, p_employee_code, p_site_ids);
$$;

comment on function public.rpc_create_staff(uuid, text, text, uuid[]) is
  'Privileged (fresh MFA): add a person without a login (kiosk only) on active sites. Managers: managed sites only. Returns the employee id.';

create function public.rpc_update_employee(
  p_employee_id uuid,
  p_display_name text,
  p_employee_code text,
  p_site_ids uuid[]
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.update_employee(p_employee_id, p_display_name, p_employee_code, p_site_ids);
$$;

comment on function public.rpc_update_employee(uuid, text, text, uuid[]) is
  'Privileged (fresh MFA), manager-scoped like rpc_set_employee_pin: change name, code and sites. Refused once the person left.';

create function public.rpc_create_site(p_org uuid, p_name text)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select private.create_site(p_org, p_name);
$$;

comment on function public.rpc_create_site(uuid, text) is
  'Owner/admin with fresh MFA: add a location (organization timezone). Returns the site id.';

create function public.rpc_update_site(p_site_id uuid, p_name text, p_active boolean)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.update_site(p_site_id, p_name, p_active);
$$;

comment on function public.rpc_update_site(uuid, text, boolean) is
  'Owner/admin with fresh MFA: rename or (de)activate a location. Never the last active one, never with someone clocked in.';

create function public.rpc_resend_invitation(p_id uuid)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select private.resend_invitation(p_id);
$$;

comment on function public.rpc_resend_invitation(uuid) is
  'Privileged (fresh MFA): renew an open invitation for 7 days and return its e-mail. Owners and admins any, a manager their own; once a minute.';

create function public.rpc_invited_auth_user_id(p_invitation_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select private.invited_auth_user_id(p_invitation_id);
$$;

comment on function public.rpc_invited_auth_user_id(uuid) is
  'service_role only: the existing auth user behind an open, unexpired invitation''s e-mail (null if none).';

create function public.rpc_admin_auth_user_id(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select private.admin_auth_user_id(p_email);
$$;

comment on function public.rpc_admin_auth_user_id(text) is
  'service_role only (operator CLI): the auth user id for an e-mail, or null.';

create function public.rpc_admin_record_mfa_reset(p_user_id uuid, p_factors_removed integer)
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  select private.admin_record_mfa_reset(p_user_id, p_factors_removed);
$$;

comment on function public.rpc_admin_record_mfa_reset(uuid, integer) is
  'service_role only (operator CLI): end every session of a login after its MFA factors were removed; audited per organization.';

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.has_open_shift_at(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.person_input_problem(text, text) from public, anon, authenticated, service_role;
revoke all on function private.checked_site_ids(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.create_staff(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.update_employee(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.create_site(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.update_site(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.resend_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function private.invited_auth_user_id(uuid) from public, anon, authenticated, service_role;
revoke all on function private.admin_record_mfa_reset(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function private.admin_auth_user_id(text) from public, anon, authenticated, service_role;

revoke all on function public.rpc_create_staff(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.rpc_update_employee(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.rpc_create_site(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_update_site(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.rpc_resend_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_invited_auth_user_id(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_auth_user_id(text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_record_mfa_reset(uuid, integer) from public, anon, authenticated, service_role;

grant execute on function public.rpc_create_staff(uuid, text, text, uuid[]) to authenticated;
grant execute on function public.rpc_update_employee(uuid, text, text, uuid[]) to authenticated;
grant execute on function public.rpc_create_site(uuid, text) to authenticated;
grant execute on function public.rpc_update_site(uuid, text, boolean) to authenticated;
grant execute on function public.rpc_resend_invitation(uuid) to authenticated;
grant execute on function public.rpc_invited_auth_user_id(uuid) to service_role;
grant execute on function public.rpc_admin_auth_user_id(text) to service_role;
grant execute on function public.rpc_admin_record_mfa_reset(uuid, integer) to service_role;
