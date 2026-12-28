-- Closing an invitation that was never accepted leaves nothing in the way.
--
-- 1. close_invitation: releases the employee code of the person who never joined (kept
--    when hours were registered on it), and also removes a membership that was
--    suspended before it was ever accepted. Without that, offboarding someone and then
--    withdrawing the invitation left a membership without an employee: the address was
--    'already_member_suspended' for good, with nobody to take back into service.
-- 2. offboard_employee: closes the person's open invitation (cause 'offboarded').
-- 3. invite_member: a code in use is 'employee_code_in_use' instead of a raw unique
--    violation, as in create_staff and update_employee.
-- 4. close_invitation also deletes the login that was made for this invitation, when the
--    person never came in. Such a login is confirmed from the start (invite.ts), so with a
--    mistyped address anybody could have login codes mailed to a stranger for years.
--
-- Bodies are copied from 20261211012000_invite_existing_employee.sql (close_invitation),
-- 20261211012100_offboarding_leavers.sql (offboard_employee) and
-- 20261211014900_final_review_fixes.sql (invite_member); only the commented parts are
-- new. Signatures and privileges are unchanged.

create or replace function private.close_invitation(p_invitation public.invitations, p_cause text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unused boolean;
begin
  update public.invitations as invitation
  set status = 'revoked',
      membership_id = null
  where invitation.id = p_invitation.id;

  if p_invitation.membership_id is not null then
    update public.employees as employee
    set user_id = null
    where employee.organization_id = p_invitation.organization_id
      and employee.id = p_invitation.employee_id
      and employee.user_id = p_invitation.user_id;

    -- 'suspended' too: someone taken out of service before they accepted. An open
    -- invitation's membership was never active, so nothing of value is removed.
    delete from public.memberships as member
    where member.organization_id = p_invitation.organization_id
      and member.id = p_invitation.membership_id
      and member.status in ('invited', 'suspended');
  end if;

  -- The person never joined: out of service from today, so retention covers them.
  -- Not for an existing employee who was only offered a login: they keep working
  -- (on the kiosk), so the record stays as it was.
  -- The employee code is free again for the next try, unless hours were registered
  -- on it (someone invited can already clock on the kiosk): then it stays with them.
  -- Taken out of service: they keep it like everyone who leaves, for "Terug in dienst".
  if not p_invitation.for_existing_employee then
    update public.employees as employee
    set active = false,
        left_at = coalesce(employee.left_at, private.org_today(employee.organization_id)),
        employee_code = case
          when p_cause = 'offboarded' or exists (
            select 1
            from public.clock_events as event
            where event.organization_id = employee.organization_id
              and event.employee_id = employee.id
          ) then employee.employee_code
        end
    where employee.organization_id = p_invitation.organization_id
      and employee.id = p_invitation.employee_id;
  end if;

  -- Only a login an invitation brought (this one, or an earlier one of another company; a
  -- minute for clocks that differ), never used and needed by nobody else. The row lock comes first, so a membership being added right now is
  -- seen: its foreign key check waits for the same row.
  if p_invitation.user_id is not null then
    select auth_user.last_sign_in_at is null
      and auth_user.created_at >= (
        select pg_catalog.min(brought.created_at)
        from public.invitations as brought
        where brought.user_id = p_invitation.user_id
      ) - interval '1 minute'
    into v_unused
    from auth.users as auth_user
    where auth_user.id = p_invitation.user_id
    for update;

    if v_unused
      and not exists (
        select 1
        from public.memberships as member
        where member.user_id = p_invitation.user_id
      )
      and not exists (
        select 1
        from public.invitations as other
        where other.email = p_invitation.email
          and other.status in ('pending', 'linked')
          and other.expires_at > pg_catalog.clock_timestamp()
      )
    then
      perform private._release_login(p_invitation.organization_id, p_invitation.user_id);
    end if;
  end if;

  perform private.write_audit(
    p_invitation.organization_id,
    'member.invitation_revoked',
    'invitation',
    p_invitation.id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'employee_id', p_invitation.employee_id,
      'membership_id', p_invitation.membership_id,
      'cause', p_cause
    ))
  );
end;
$$;

create or replace function private.offboard_employee(p_employee_id uuid, p_left_at date default null)
returns date
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_target public.memberships;
  v_last public.clock_events;
  v_today date;
  v_left_at date;
  v_last_event date;
  v_invitation public.invitations;
  v_pins integer;
  v_sessions integer := 0;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_target := private.require_offboard_scope(v_employee);

  -- Open invitations before the employee row: the order of linking and revoking.
  perform 1
  from public.invitations as invitation
  where invitation.organization_id = v_employee.organization_id
    and invitation.employee_id = v_employee.id
    and invitation.status in ('pending', 'linked')
  order by invitation.id
  for update;

  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if v_employee.left_at is not null or v_employee.anonymised_at is not null then
    raise exception using errcode = '55000', message = 'already_left';
  end if;

  -- Reinstating would lift a suspension that offboarding did not set.
  if v_target.id is not null and v_target.status = 'suspended' then
    raise exception using errcode = '55000', message = 'membership_suspended';
  end if;

  v_today := private.org_today(v_employee.organization_id);
  v_left_at := coalesce(p_left_at, v_today);
  if v_left_at > v_today or v_left_at < v_today - 366 then
    raise exception using errcode = '22023', message = 'invalid_left_at';
  end if;

  -- The retention clock may never start before the person's own last fact.
  select (pg_catalog.max(event.occurred_at) at time zone organization.timezone)::date
  into v_last_event
  from public.clock_events as event
  join public.organizations as organization on organization.id = event.organization_id
  where event.organization_id = v_employee.organization_id
    and event.employee_id = v_employee.id
  group by organization.timezone;

  if v_left_at < v_last_event then
    raise exception using errcode = '22023', message = 'left_at_before_last_event';
  end if;

  -- After leaving, nobody can close a shift any more (corrections refuse inactive
  -- people), so it must be closed first. One state per person across all sites.
  v_last := private.last_effective_event(v_employee.organization_id, v_employee.id);
  if v_last.id is not null and private.clock_state_after(v_last.type) <> 'off' then
    raise exception using errcode = '55000', message = 'open_shift';
  end if;

  update public.employees as employee
  set left_at = v_left_at,
      active = false
  where employee.id = v_employee.id;

  -- Never accepted: the invitation closes with it. That unlinks the login and removes
  -- the unused membership, so the address stays free and whoever reads that mailbox
  -- is not treated as someone who worked here (self-export). left_at is set already.
  for v_invitation in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = v_employee.organization_id
      and invitation.employee_id = v_employee.id
      and invitation.status in ('pending', 'linked')
    order by invitation.id
    for update
  loop
    perform private.close_invitation(v_invitation, 'offboarded');
  end loop;

  -- Changes nothing when the membership just went with its invitation.
  if v_target.id is not null then
    update public.memberships as member
    set status = 'suspended'
    where member.id = v_target.id;
  end if;

  -- A kiosk PIN outlives nothing: reinstating needs a new one.
  delete from public.employee_pins as pin
  where pin.organization_id = v_employee.organization_id
    and pin.employee_id = v_employee.id;
  get diagnostics v_pins = row_count;

  -- Sessions belong to the login. The suspension above already ends all access
  -- here; only a login that has nowhere else to work is signed out.
  if v_employee.user_id is not null
    and not exists (
      select 1
      from public.memberships as other
      where other.user_id = v_employee.user_id
        and other.status = 'active'
    )
  then
    v_sessions := private.revoke_all_sessions(v_employee.user_id);
  end if;

  perform private.write_audit(
    v_employee.organization_id,
    'employee.offboarded',
    'employee',
    v_employee.id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'left_at', v_left_at,
      'membership_id', v_target.id,
      'previous_status', v_target.status,
      'pin_deleted', v_pins > 0,
      'sessions_revoked', v_sessions
    ))
  );

  return v_left_at;
end;
$$;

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
  v_member_status text;
begin
  v_membership := private.require_privileged(p_org);

  if p_role is null or p_role not in ('admin', 'manager', 'employee') then
    raise exception using errcode = '22023', message = 'invalid_role';
  end if;

  -- Managers invite employees only; an admin invites employees and managers (never
  -- an admin: only the owner creates admins, as in change_member_role).
  if (v_membership.role = 'manager' and p_role <> 'employee')
    or (v_membership.role = 'admin' and p_role = 'admin')
  then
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

  select member.status
  into v_member_status
  from public.memberships as member
  join auth.users as auth_user
    on auth_user.id = member.user_id
  where member.organization_id = p_org
    and pg_catalog.lower(auth_user.email) = v_email;

  if found then
    -- Someone who left is still a member (suspended): say so, so the inviter
    -- knows to use "Terug in dienst". Still refused: no re-invite of leavers.
    raise exception using errcode = '23505',
      message = case when v_member_status = 'suspended' then 'already_member_suspended' else 'already_member' end;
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

  -- The same answer as rpc_create_staff and rpc_update_employee for a code in use.
  begin
    insert into public.employees (organization_id, display_name, employee_code, statute, language)
    values (
      p_org,
      pg_catalog.btrim(p_display_name),
      nullif(pg_catalog.btrim(p_employee_code), ''),
      p_statute,
      p_language
    )
    returning id into v_employee_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'employee_code_in_use';
  end;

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
