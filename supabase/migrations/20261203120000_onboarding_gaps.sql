-- Onboarding gaps (ADR 012).
--
-- 1. rpc_create_staff: staff without a login (kiosk-only workers).
-- 2. rpc_update_employee: fix a name or code, change sites.
-- 3. rpc_create_site / rpc_update_site: owners and admins manage locations;
--    a site is deactivated, never deleted.
-- 4. Invitations: rpc_resend_invitation (+ rpc_confirm_invitation_resent), a
--    service_role-only lookup of the auth user behind an open invitation (an
--    e-mail that already has a login), a 60-per-hour cap on invitations, and
--    the invitee's own accept / decline / list for logins that already belong
--    to another organization.
-- 5. private.sign_out_everywhere refuses people who have not accepted yet.
-- 6. Operator support for `pnpm ops reset-mfa`: one atomic function that
--    removes the factors and ends every session of a login, with audit rows.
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

  -- At most 60 changes per actor per hour (not serialised: concurrent calls by
  -- one actor may pass a few more).
  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.audit_log as recent
      where recent.organization_id = v_employee.organization_id
        and recent.actor_user_id = (select auth.uid())
        and recent.action = 'employee.updated'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'update_rate_limited';
  end if;

  -- The employee lock, then the row: clocking at a site and changing the
  -- site list never interleave.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(p_employee_id::text));

  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  -- The hierarchy is decided on the locked row. Someone who has not accepted
  -- yet counts with the role they were invited for.
  if v_employee.user_id is not null then
    select member.role
    into v_target_role
    from public.memberships as member
    where member.organization_id = v_employee.organization_id
      and member.user_id = v_employee.user_id;
  end if;

  if v_target_role is null then
    select invitation.role
    into v_target_role
    from public.invitations as invitation
    where invitation.organization_id = v_employee.organization_id
      and invitation.employee_id = p_employee_id
      and invitation.status in ('pending', 'linked')
    order by invitation.created_at desc
    limit 1;
  end if;

  if (v_caller.role = 'manager' and coalesce(v_target_role, 'employee') <> 'employee')
    or (v_target_role = 'owner' and v_caller.role <> 'owner')
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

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
    v_changed := pg_catalog.array_append(v_changed, 'display_name'::text);
  end if;
  if v_employee.employee_code is distinct from v_code then
    v_changed := pg_catalog.array_append(v_changed, 'employee_code'::text);
  end if;
  if cardinality(v_added) > 0 or cardinality(v_removed) > 0 then
    v_changed := pg_catalog.array_append(v_changed, 'sites'::text);
  end if;

  if cardinality(v_changed) = 0 then
    return;
  end if;

  begin
    update public.employees as employee
    set display_name = v_name,
        employee_code = v_code
    where employee.id = p_employee_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'employee_code_in_use';
  end;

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

  -- Deactivating checks who is clocked in: take the employee locks first (1003,
  -- in id order, so two deactivations cannot deadlock), then the site row.
  if not p_active then
    for v_assigned in
      select assignment.employee_id
      from public.site_assignments as assignment
      join public.employees as employee
        on employee.organization_id = assignment.organization_id
       and employee.id = assignment.employee_id
       and employee.active
      where assignment.organization_id = v_site.organization_id
        and assignment.site_id = p_site_id
      order by assignment.employee_id
    loop
      perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(v_assigned.employee_id::text));
    end loop;
  end if;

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

-- 4. Invitations ------------------------------------------------------------------------------

create or replace function private.invite_member(
  p_org uuid,
  p_email text,
  p_role text,
  p_display_name text,
  p_site_ids uuid[],
  p_employee_code text default null,
  p_statute text default 'other',
  p_language text default 'nl-BE'
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_membership public.memberships;
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_site_ids uuid[] := coalesce(p_site_ids, '{}');
  v_expired public.invitations;
  v_employee_id uuid;
  v_invitation_id uuid;
begin
  v_membership := private.require_privileged(p_org);

  if p_role is null or p_role not in ('admin', 'manager', 'employee') then
    raise exception using errcode = '22023', message = 'invalid_role';
  end if;

  -- Managers invite employees only; managers and admins come from an owner or admin.
  if v_membership.role = 'manager' and p_role <> 'employee' then
    raise exception using errcode = '42501', message = 'role_not_allowed';
  end if;

  if v_email is null
    or pg_catalog.char_length(v_email) > 254
    or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;

  if p_display_name is null
    or pg_catalog.btrim(p_display_name) = ''
    or pg_catalog.char_length(p_display_name) > 200
    or (p_employee_code is not null and (pg_catalog.btrim(p_employee_code) = '' or pg_catalog.char_length(p_employee_code) > 64))
    or p_statute is null
    or p_statute not in ('bediende', 'arbeider', 'student', 'flexi', 'interim', 'other')
    or p_language is null
    or p_language !~ '^[a-z]{2}(-[A-Z]{2})?$'
    or cardinality(v_site_ids) > 50
    or array_position(v_site_ids, null) is not null
  then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- At most 60 invitations per actor per hour (not serialised: concurrent calls
  -- by one actor may pass a few more).
  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.audit_log as recent
      where recent.organization_id = p_org
        and recent.actor_user_id = (select auth.uid())
        and recent.action = 'member.invited'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'invite_rate_limited';
  end if;

  select pg_catalog.array_agg(distinct site.id order by site.id)
  into v_site_ids
  from pg_catalog.unnest(v_site_ids) as requested (site_id)
  join public.sites as site
    on site.id = requested.site_id
   and site.organization_id = p_org
   and site.active;

  v_site_ids := coalesce(v_site_ids, '{}');

  if cardinality(v_site_ids) <> (
    select pg_catalog.count(distinct requested.site_id)
    from pg_catalog.unnest(coalesce(p_site_ids, '{}')) as requested (site_id)
  ) then
    raise exception using errcode = '22023', message = 'invalid_site';
  end if;

  -- A manager places people only on sites they manage, and on at least one,
  -- so the new employee is inside their own scope.
  if v_membership.role = 'manager' and (
    cardinality(v_site_ids) = 0
    or exists (
      select 1
      from pg_catalog.unnest(v_site_ids) as requested (site_id)
      where not exists (
        select 1
        from public.site_assignments as managed
        where managed.organization_id = p_org
          and managed.membership_id = v_membership.id
          and managed.site_id = requested.site_id
      )
    )
  ) then
    raise exception using errcode = '42501', message = 'site_not_managed';
  end if;

  -- An expired open invitation no longer blocks a new one: close it first
  -- (this also removes its never-activated membership).
  for v_expired in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = p_org
      and invitation.email = v_email
      and invitation.status in ('pending', 'linked')
      and invitation.expires_at <= pg_catalog.clock_timestamp()
    for update
  loop
    perform private.close_invitation(v_expired, 'expired');
  end loop;

  if exists (
    select 1
    from public.memberships as member
    join auth.users as auth_user
      on auth_user.id = member.user_id
    where member.organization_id = p_org
      and pg_catalog.lower(auth_user.email) = v_email
  ) then
    raise exception using errcode = '23505', message = 'already_member';
  end if;

  if exists (
    select 1
    from public.invitations as open_invitation
    where open_invitation.organization_id = p_org
      and open_invitation.email = v_email
      and open_invitation.status in ('pending', 'linked')
  ) then
    raise exception using errcode = '23505', message = 'already_invited';
  end if;

  insert into public.employees (organization_id, display_name, employee_code, statute, language)
  values (
    p_org,
    pg_catalog.btrim(p_display_name),
    nullif(pg_catalog.btrim(p_employee_code), ''),
    p_statute,
    p_language
  )
  returning id into v_employee_id;

  insert into public.site_assignments (organization_id, site_id, employee_id)
  select p_org, requested.site_id, v_employee_id
  from pg_catalog.unnest(v_site_ids) as requested (site_id);

  insert into public.invitations (organization_id, email, role, employee_id, site_ids, invited_by)
  values (p_org, v_email, p_role, v_employee_id, v_site_ids, (select auth.uid()))
  returning id into v_invitation_id;

  perform private.write_audit(
    p_org,
    'member.invited',
    'invitation',
    v_invitation_id,
    pg_catalog.jsonb_build_object(
      'employee_id', v_employee_id,
      'role', p_role,
      'site_ids', pg_catalog.to_jsonb(v_site_ids)
    )
  );

  return v_invitation_id;
end;
$$;

-- Renews a still-open invitation (7 more days), stamps the send time (the resend
-- cooldown) and tells the caller where to send it. Same scope as revoking: owners
-- and admins any, a manager their own. The mail itself goes out from the server;
-- only when it went out does rpc_confirm_invitation_resent write the audit row.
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

  return v_invitation.email;
end;
$$;

-- The audit row of a resend, written after the mail went out. Same scope as the
-- resend, only shortly after it, and once per resend.
create function private.confirm_invitation_resent(p_id uuid)
returns void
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

  if v_invitation.status not in ('pending', 'linked')
    or v_invitation.last_sent_at < pg_catalog.clock_timestamp() - interval '10 minutes'
  then
    raise exception using errcode = '55000', message = 'resend_not_pending';
  end if;

  -- Confirming twice writes one row.
  if exists (
    select 1
    from public.audit_log as logged
    where logged.organization_id = v_invitation.organization_id
      and logged.action = 'member.invitation_resent'
      and logged.entity_id = p_id
      and logged.created_at >= v_invitation.last_sent_at
  ) then
    return;
  end if;

  perform private.write_audit(
    v_invitation.organization_id,
    'member.invitation_resent',
    'invitation',
    p_id,
    pg_catalog.jsonb_build_object('employee_id', v_invitation.employee_id)
  );
end;
$$;

-- service_role: the id of the (not deleted, not single-sign-on) auth user whose
-- e-mail is the one of an open, unexpired invitation. Nothing else is looked up and
-- no e-mail is accepted, so this cannot enumerate accounts. An invited user who has
-- not confirmed yet must still resolve (that is who a resend is for), so the
-- confirmation date is not required. GoTrue stores e-mails lowercased, which keeps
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
   and not auth_user.is_sso_user
  where invitation.id = p_invitation_id
    and invitation.status in ('pending', 'linked')
    and invitation.expires_at > pg_catalog.clock_timestamp()
  order by auth_user.created_at
  limit 1;
$$;

-- The invitee, for a login that already belongs to another organization: what is
-- waiting for them, and accept or decline each invitation on its own. (A login
-- without any active membership still accepts everything with
-- rpc_accept_membership.) The invitee sees the organization name of an invitation
-- addressed to them, nothing else.
create function private.my_pending_invitations()
returns table (invitation_id uuid, organization_name text, role text, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  return query
  select invitation.id, organization.name, invitation.role, invitation.expires_at
  from public.invitations as invitation
  join public.memberships as member
    on member.organization_id = invitation.organization_id
   and member.id = invitation.membership_id
  join public.organizations as organization
    on organization.id = invitation.organization_id
  where invitation.user_id = v_user_id
    and invitation.status = 'linked'
    and invitation.expires_at > pg_catalog.clock_timestamp()
    and member.user_id = v_user_id
    and member.status = 'invited'
  order by invitation.created_at, invitation.id;
end;
$$;

create function private.accept_invitation(p_invitation_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_invitation public.invitations;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  select invitation.*
  into v_invitation
  from public.invitations as invitation
  join public.memberships as member
    on member.organization_id = invitation.organization_id
   and member.id = invitation.membership_id
  where invitation.id = p_invitation_id
    and invitation.user_id = v_user_id
    and invitation.status = 'linked'
    and invitation.expires_at > pg_catalog.clock_timestamp()
    and member.user_id = v_user_id
    and member.status = 'invited'
  for update of invitation, member;

  if not found then
    raise exception using errcode = '55000', message = 'invitation_not_open';
  end if;

  update public.memberships as member
  set status = 'active'
  where member.id = v_invitation.membership_id;

  update public.invitations as invitation
  set status = 'accepted'
  where invitation.id = v_invitation.id;

  perform private.write_audit(
    v_invitation.organization_id,
    'member.accepted',
    'membership',
    v_invitation.membership_id,
    pg_catalog.jsonb_build_object('invitation_id', v_invitation.id, 'employee_id', v_invitation.employee_id)
  );

  return v_invitation.membership_id;
end;
$$;

-- Declining closes the invitation like a revoke (membership and login link removed,
-- the employee row out of service); the audit row says it was declined.
create function private.decline_invitation(p_invitation_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_invitation public.invitations;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  select invitation.*
  into v_invitation
  from public.invitations as invitation
  where invitation.id = p_invitation_id
    and invitation.user_id = v_user_id
    and invitation.status = 'linked'
  for update;

  if not found then
    raise exception using errcode = '55000', message = 'invitation_not_open';
  end if;

  perform private.close_invitation(v_invitation, 'declined');
end;
$$;

-- 5. Sign-out: only people who accepted (or were suspended) ----------------------------------

create or replace function private.sign_out_everywhere(p_employee_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_caller public.memberships;
  v_organization_id uuid;
  v_user_id uuid;
  v_target_role text;
  v_target_status text;
  v_sessions integer;
begin
  select employee.organization_id, employee.user_id
  into v_organization_id, v_user_id
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_caller := private.require_privileged(v_organization_id);

  if not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if v_user_id is null then
    raise exception using errcode = '22023', message = 'employee_has_no_login';
  end if;

  select member.role, member.status
  into v_target_role, v_target_status
  from public.memberships as member
  where member.organization_id = v_organization_id
    and member.user_id = v_user_id;

  -- Sessions belong to the login, not to one organization. Someone who was only
  -- invited here (and may be a member elsewhere) has not accepted: not ours to
  -- sign out. Offboarding signs out a membership it has just suspended, so
  -- suspended people stay in scope.
  if v_target_status is null or v_target_status = 'invited' then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if (v_caller.role = 'manager' and v_target_role <> 'employee')
    or (v_target_role = 'owner' and v_caller.role <> 'owner')
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  delete from auth.refresh_tokens as token
  where token.user_id = v_user_id::text;

  delete from auth.sessions as session
  where session.user_id = v_user_id;

  get diagnostics v_sessions = row_count;

  perform private.write_audit(
    v_organization_id,
    'member.signed_out_everywhere',
    'employee',
    p_employee_id,
    pg_catalog.jsonb_build_object('user_id', v_user_id, 'sessions_revoked', v_sessions)
  );

  return v_sessions;
end;
$$;

-- 6. Operator: pnpm ops reset-mfa ----------------------------------------------------------------

-- service_role: what a reset would touch, for the operator to read before
-- confirming: the login, its number of MFA factors and the roles of its memberships
-- (no names). No row when the e-mail has no (non-SSO, not deleted) login.
create function private.admin_mfa_reset_info(p_email text)
returns table (user_id uuid, factor_count integer, roles text[])
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth_user.id,
    (select pg_catalog.count(*)::integer from auth.mfa_factors as factor where factor.user_id = auth_user.id),
    coalesce((
      select pg_catalog.array_agg(member.role order by member.organization_id)
      from public.memberships as member
      where member.user_id = auth_user.id
    ), '{}')
  from auth.users as auth_user
  where auth_user.email = pg_catalog.lower(pg_catalog.btrim(p_email))
    and auth_user.deleted_at is null
    and not auth_user.is_sso_user
  order by auth_user.created_at
  limit 1;
$$;

-- service_role: in one transaction removes every MFA factor of the login, ends all
-- its sessions (they sign in again with an e-mail code) and writes one audit row per
-- organization the person belongs to. audit_log needs an organization, so a login
-- without memberships is reset without an audit row (audited_orgs = 0).
create function private.admin_reset_mfa(p_user_id uuid)
returns table (factors_removed integer, sessions_revoked integer, audited_orgs integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_factors integer;
  v_sessions integer;
  v_audited integer := 0;
  v_member record;
begin
  if p_user_id is null or not exists (
    select 1
    from auth.users as auth_user
    where auth_user.id = p_user_id
      and auth_user.deleted_at is null
      and not auth_user.is_sso_user
  ) then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  delete from auth.mfa_factors as factor
  where factor.user_id = p_user_id;
  get diagnostics v_factors = row_count;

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
        'factors_removed', v_factors,
        'sessions_revoked', v_sessions
      )
    );
    v_audited := v_audited + 1;
  end loop;

  return query select v_factors, v_sessions, v_audited;
end;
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
  'Privileged (fresh MFA): renew an open invitation for 7 days and return its e-mail. Owners and admins any, a manager their own; once a minute. Followed by rpc_confirm_invitation_resent once the mail went out.';

create function public.rpc_confirm_invitation_resent(p_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.confirm_invitation_resent(p_id);
$$;

comment on function public.rpc_confirm_invitation_resent(uuid) is
  'Privileged (fresh MFA), same scope as the resend: audit that the resent mail went out. Once per resend.';

create function public.rpc_my_pending_invitations()
returns table (invitation_id uuid, organization_name text, role text, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.my_pending_invitations();
$$;

comment on function public.rpc_my_pending_invitations() is
  'The caller''s own linked, unexpired invitations that wait for an answer.';

create function public.rpc_accept_invitation(p_invitation_id uuid)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select private.accept_invitation(p_invitation_id);
$$;

comment on function public.rpc_accept_invitation(uuid) is
  'The invitee: accept one of their own open invitations. Returns the membership id.';

create function public.rpc_decline_invitation(p_invitation_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.decline_invitation(p_invitation_id);
$$;

comment on function public.rpc_decline_invitation(uuid) is
  'The invitee: decline one of their own linked invitations (closed like a revoke, audited).';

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

create function public.rpc_admin_mfa_reset_info(p_email text)
returns table (user_id uuid, factor_count integer, roles text[])
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.admin_mfa_reset_info(p_email);
$$;

comment on function public.rpc_admin_mfa_reset_info(text) is
  'service_role only (operator CLI): login id, number of MFA factors and membership roles for an e-mail.';

create function public.rpc_admin_reset_mfa(p_user_id uuid)
returns table (factors_removed integer, sessions_revoked integer, audited_orgs integer)
language sql
volatile
security definer
set search_path = ''
as $$
  select * from private.admin_reset_mfa(p_user_id);
$$;

comment on function public.rpc_admin_reset_mfa(uuid) is
  'service_role only (operator CLI): remove all MFA factors and end all sessions of a login in one transaction; audited per organization.';

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.has_open_shift_at(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.person_input_problem(text, text) from public, anon, authenticated, service_role;
revoke all on function private.checked_site_ids(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.create_staff(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.update_employee(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.create_site(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.update_site(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.resend_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function private.confirm_invitation_resent(uuid) from public, anon, authenticated, service_role;
revoke all on function private.invited_auth_user_id(uuid) from public, anon, authenticated, service_role;
revoke all on function private.my_pending_invitations() from public, anon, authenticated, service_role;
revoke all on function private.accept_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function private.decline_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function private.admin_mfa_reset_info(text) from public, anon, authenticated, service_role;
revoke all on function private.admin_reset_mfa(uuid) from public, anon, authenticated, service_role;

revoke all on function public.rpc_create_staff(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.rpc_update_employee(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.rpc_create_site(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_update_site(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.rpc_resend_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_confirm_invitation_resent(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_my_pending_invitations() from public, anon, authenticated, service_role;
revoke all on function public.rpc_accept_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_decline_invitation(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_invited_auth_user_id(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_mfa_reset_info(text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_reset_mfa(uuid) from public, anon, authenticated, service_role;

grant execute on function public.rpc_create_staff(uuid, text, text, uuid[]) to authenticated;
grant execute on function public.rpc_update_employee(uuid, text, text, uuid[]) to authenticated;
grant execute on function public.rpc_create_site(uuid, text) to authenticated;
grant execute on function public.rpc_update_site(uuid, text, boolean) to authenticated;
grant execute on function public.rpc_resend_invitation(uuid) to authenticated;
grant execute on function public.rpc_confirm_invitation_resent(uuid) to authenticated;
grant execute on function public.rpc_my_pending_invitations() to authenticated;
grant execute on function public.rpc_accept_invitation(uuid) to authenticated;
grant execute on function public.rpc_decline_invitation(uuid) to authenticated;
grant execute on function public.rpc_invited_auth_user_id(uuid) to service_role;
grant execute on function public.rpc_admin_mfa_reset_info(text) to service_role;
grant execute on function public.rpc_admin_reset_mfa(uuid) to service_role;
