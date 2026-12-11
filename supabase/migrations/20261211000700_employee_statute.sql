-- Employee statute (ADR 013): set it for staff without a login, change it later.
--
-- 1. private.is_valid_statute: the one list of allowed statutes. invite_member,
--    create_staff and set_employee_statute all validate through it.
-- 2. rpc_create_staff gets p_statute (last, default 'other'). The old
--    four-argument functions are dropped, so no overload remains.
-- 3. rpc_set_employee_statute: a separate action (update_employee keeps its
--    signature). Same hierarchy as update_employee; applies to the whole
--    record (no history); audited as 'employee.statute_changed' {from, to}.
--    Module data stays when the statute moves away from a module.

-- 1. The allowed statutes ----------------------------------------------------------------------

-- Must match the employees_statute_check constraint and the statutes in
-- @cloxa/db (statuteValues).
create function private.is_valid_statute(p_statute text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_statute = any (array['bediende', 'arbeider', 'student', 'flexi', 'interim', 'other']::text[]),
    false
  );
$$;

comment on function private.is_valid_statute(text) is
  'The allowed employee statutes (null is not valid).';

-- invite_member (replaced as a whole; the only change is that the statute is
-- checked with private.is_valid_statute). Privileges stay as they were.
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
    or not private.is_valid_statute(p_statute)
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

-- 2. rpc_create_staff with a statute -------------------------------------------------------------

drop function public.rpc_create_staff(uuid, text, text, uuid[]);
drop function private.create_staff(uuid, text, text, uuid[]);

create function private.create_staff(
  p_org uuid,
  p_display_name text,
  p_employee_code text,
  p_site_ids uuid[],
  p_statute text default 'other'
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

  if private.person_input_problem(p_display_name, p_employee_code)
    or not private.is_valid_statute(p_statute)
  then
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
    insert into public.employees (organization_id, display_name, employee_code, statute)
    values (p_org, pg_catalog.btrim(p_display_name), v_code, p_statute)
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
    pg_catalog.jsonb_build_object(
      'site_ids', pg_catalog.to_jsonb(v_site_ids),
      'statute', p_statute
    )
  );

  return v_employee_id;
end;
$$;

create function public.rpc_create_staff(
  p_org uuid,
  p_display_name text,
  p_employee_code text default null,
  p_site_ids uuid[] default '{}',
  p_statute text default 'other'
)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select private.create_staff(p_org, p_display_name, p_employee_code, p_site_ids, p_statute);
$$;

comment on function public.rpc_create_staff(uuid, text, text, uuid[], text) is
  'Privileged (fresh MFA): add a person without a login (kiosk only) on active sites, with a statute (default other). Managers: managed sites only. Returns the employee id.';

-- 3. rpc_set_employee_statute ---------------------------------------------------------------------

-- Same hierarchy as private.update_employee: a manager reaches employees (or
-- people without a login) they can see; only an owner touches an owner. The
-- statute applies to the whole record; the counters that follow it are
-- indicative. Module data is kept, never deleted, when the statute moves away.
create function private.set_employee_statute(p_employee_id uuid, p_statute text)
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
        and recent.action = 'employee.statute_changed'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'update_rate_limited';
  end if;

  -- The hierarchy and the state are decided on the locked row.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  -- Someone who has not accepted yet counts with the role they were invited for.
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

  if not private.is_valid_statute(p_statute) then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  if v_employee.statute = p_statute then
    return;
  end if;

  update public.employees as employee
  set statute = p_statute
  where employee.id = p_employee_id;

  -- Enumerated values only: no names in the audit trail.
  perform private.write_audit(
    v_employee.organization_id,
    'employee.statute_changed',
    'employee',
    p_employee_id,
    pg_catalog.jsonb_build_object('from', v_employee.statute, 'to', p_statute)
  );
end;
$$;

create function public.rpc_set_employee_statute(p_employee_id uuid, p_statute text)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.set_employee_statute(p_employee_id, p_statute);
$$;

comment on function public.rpc_set_employee_statute(uuid, text) is
  'Privileged (fresh MFA), scoped like rpc_update_employee: change the statute of the whole record (audited). Module data is kept. Refused once the person left.';

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.is_valid_statute(text) from public, anon, authenticated, service_role;
revoke all on function private.create_staff(uuid, text, text, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function private.set_employee_statute(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_create_staff(uuid, text, text, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_set_employee_statute(uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.rpc_create_staff(uuid, text, text, uuid[], text) to authenticated;
grant execute on function public.rpc_set_employee_statute(uuid, text) to authenticated;
