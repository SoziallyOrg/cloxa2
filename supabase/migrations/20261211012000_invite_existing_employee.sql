-- Give an existing kiosk-only person a login on the same employee record (ADR 015).
--
-- 1. invitations.for_existing_employee marks an invitation for a record that
--    already existed (kiosk-only staff). Closing such an invitation (decline,
--    expiry, revoke) only unlinks the login and removes the unused membership:
--    the person keeps working, so the employee row stays in service.
-- 2. close_invitation: the 20260929170000 definition plus that marker.
-- 3. link_invited_user: the 20260928140000 definition; linking now also needs
--    the employee to be in service and not anonymised.
-- 4. rpc_invite_existing_employee: invite an e-mail address for one employee row
--    of the caller's own organization. Name, code, statute, language and sites
--    are the record's own; nothing about the person comes from the caller.

alter table public.invitations
  add column for_existing_employee boolean not null default false;

comment on column public.invitations.for_existing_employee is
  'True when the invitation gives an existing employee row (kiosk-only staff) a login: closing it never takes the person out of service.';

-- 2. close_invitation --------------------------------------------------------------------

create or replace function private.close_invitation(p_invitation public.invitations, p_cause text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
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

    delete from public.memberships as member
    where member.organization_id = p_invitation.organization_id
      and member.id = p_invitation.membership_id
      and member.status = 'invited';
  end if;

  -- The person never joined: out of service from today, so retention covers them.
  -- Not for an existing employee who was only offered a login: they keep working
  -- (on the kiosk), so the record stays as it was.
  if not p_invitation.for_existing_employee then
    update public.employees as employee
    set active = false,
        left_at = coalesce(employee.left_at, private.org_today(employee.organization_id))
    where employee.organization_id = p_invitation.organization_id
      and employee.id = p_invitation.employee_id;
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

-- 3. link_invited_user -------------------------------------------------------------------

create or replace function private.link_invited_user(p_invitation_id uuid, p_user_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_invitation public.invitations;
  v_membership_id uuid;
begin
  select invitation.*
  into v_invitation
  from public.invitations as invitation
  where invitation.id = p_invitation_id
  for update;

  if not found or p_user_id is null then
    raise exception using errcode = '22023', message = 'invitation_not_found';
  end if;

  if v_invitation.status = 'revoked' then
    raise exception using errcode = '55000', message = 'invitation_revoked';
  end if;

  if v_invitation.expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = '55000', message = 'invitation_expired';
  end if;

  -- Retrying the same link is harmless.
  if v_invitation.status <> 'pending' then
    if v_invitation.user_id = p_user_id then
      return v_invitation.membership_id;
    end if;
    raise exception using errcode = '55000', message = 'invitation_not_pending';
  end if;

  if not exists (
    select 1
    from auth.users as auth_user
    where auth_user.id = p_user_id
      and auth_user.deleted_at is null
      and pg_catalog.lower(auth_user.email) = v_invitation.email
  ) then
    raise exception using errcode = '22023', message = 'user_email_mismatch';
  end if;

  if exists (
    select 1
    from public.memberships as member
    where member.organization_id = v_invitation.organization_id
      and member.user_id = p_user_id
  ) then
    raise exception using errcode = '23505', message = 'already_member';
  end if;

  insert into public.memberships (organization_id, user_id, role, status)
  values (v_invitation.organization_id, p_user_id, v_invitation.role, 'invited')
  returning id into v_membership_id;

  -- Only a record still in service: someone who left or was anonymised since the
  -- invitation was made (an existing employee may have waited a while) gets no login.
  update public.employees as employee
  set user_id = p_user_id
  where employee.organization_id = v_invitation.organization_id
    and employee.id = v_invitation.employee_id
    and employee.user_id is null
    and employee.active
    and employee.anonymised_at is null;

  if not found then
    if exists (
      select 1
      from public.employees as employee
      where employee.organization_id = v_invitation.organization_id
        and employee.id = v_invitation.employee_id
        and employee.user_id is null
    ) then
      raise exception using errcode = '55000', message = 'employee_unavailable';
    end if;
    raise exception using errcode = '55000', message = 'employee_already_linked';
  end if;

  -- An invited manager manages the sites they were invited to.
  if v_invitation.role = 'manager' then
    insert into public.site_assignments (organization_id, site_id, membership_id)
    select v_invitation.organization_id, site.id, v_membership_id
    from public.sites as site
    where site.organization_id = v_invitation.organization_id
      and site.id = any (v_invitation.site_ids);
  end if;

  update public.invitations as invitation
  set status = 'linked',
      user_id = p_user_id,
      membership_id = v_membership_id
  where invitation.id = p_invitation_id;

  perform private.write_audit(
    v_invitation.organization_id,
    'member.linked',
    'invitation',
    v_invitation.id,
    pg_catalog.jsonb_build_object(
      'membership_id', v_membership_id,
      'employee_id', v_invitation.employee_id,
      'user_id', p_user_id
    )
  );

  return v_membership_id;
end;
$$;

-- 4. rpc_invite_existing_employee --------------------------------------------------------

-- Same gates as invite_member (fresh MFA, managers invite employees only, 60 per
-- actor per hour on the 'member.invited' audit rows, e-mail already a member /
-- already invited), plus the record's own: it must belong to the caller's
-- organization and be visible to them (a manager: a managed site), be in service,
-- have no login and no open invitation. The organization is read from the record,
-- never from input, so another organization's employee id is simply "not authorized".
create function private.invite_existing_employee(
  p_employee_id uuid,
  p_email text,
  p_role text default 'employee'
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_membership public.memberships;
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_site_ids uuid[];
  v_expired public.invitations;
  v_closing public.invitations;
  v_member_status text;
  v_invitation_id uuid;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  -- Unknown, another organization's or not visible: all the same answer.
  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_employee.organization_id);

  if not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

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

  -- At most 60 invitations per actor per hour, counted with invite_member
  -- (not serialised: concurrent calls by one actor may pass a few more).
  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.audit_log as recent
      where recent.organization_id = v_employee.organization_id
        and recent.actor_user_id = (select auth.uid())
        and recent.action = 'member.invited'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'invite_rate_limited';
  end if;

  -- Per-employee lock first (order 1003 -> 1002 -> 1001), then read the record
  -- again: two invitations for one person, or an invitation racing a clock event
  -- or an offboarding, are serialised.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(p_employee_id::text));

  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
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

  -- An expired open invitation of this person no longer blocks a new one: close
  -- it first (this also unlinks a login nobody accepted). We take the record
  -- over, so that closing must not take the person out of service either.
  for v_expired in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = v_employee.organization_id
      and invitation.employee_id = p_employee_id
      and invitation.status in ('pending', 'linked')
      and invitation.expires_at <= pg_catalog.clock_timestamp()
    for update
  loop
    update public.invitations as invitation
    set for_existing_employee = true
    where invitation.id = v_expired.id
    returning invitation.* into v_closing;

    perform private.close_invitation(v_closing, 'expired');
  end loop;

  -- The same for an expired invitation of this e-mail address (someone else's
  -- record: closing it works as it always did).
  for v_expired in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = v_employee.organization_id
      and invitation.email = v_email
      and invitation.status in ('pending', 'linked')
      and invitation.expires_at <= pg_catalog.clock_timestamp()
    for update
  loop
    perform private.close_invitation(v_expired, 'expired');
  end loop;

  -- Closing may have unlinked a login nobody accepted: read the record again.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  -- Never a record that has a login: no second login, no taking over someone's record.
  if v_employee.user_id is not null then
    raise exception using errcode = '55000', message = 'employee_has_login';
  end if;

  if exists (
    select 1
    from public.invitations as open_invitation
    where open_invitation.organization_id = v_employee.organization_id
      and open_invitation.employee_id = p_employee_id
      and open_invitation.status in ('pending', 'linked')
  ) then
    raise exception using errcode = '23505', message = 'employee_already_invited';
  end if;

  select member.status
  into v_member_status
  from public.memberships as member
  join auth.users as auth_user
    on auth_user.id = member.user_id
  where member.organization_id = v_employee.organization_id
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
    where open_invitation.organization_id = v_employee.organization_id
      and open_invitation.email = v_email
      and open_invitation.status in ('pending', 'linked')
  ) then
    raise exception using errcode = '23505', message = 'already_invited';
  end if;

  -- The record's own active sites (a manager invitation manages them).
  select coalesce(pg_catalog.array_agg(assigned.site_id order by assigned.site_id), '{}')
  into v_site_ids
  from public.site_assignments as assigned
  join public.sites as site
    on site.id = assigned.site_id
   and site.organization_id = assigned.organization_id
   and site.active
  where assigned.organization_id = v_employee.organization_id
    and assigned.employee_id = p_employee_id;

  insert into public.invitations (
    organization_id, email, role, employee_id, site_ids, invited_by, for_existing_employee
  )
  values (
    v_employee.organization_id, v_email, p_role, p_employee_id, v_site_ids,
    (select auth.uid()), true
  )
  returning id into v_invitation_id;

  perform private.write_audit(
    v_employee.organization_id,
    'member.invited',
    'invitation',
    v_invitation_id,
    pg_catalog.jsonb_build_object(
      'employee_id', p_employee_id,
      'role', p_role,
      'site_ids', pg_catalog.to_jsonb(v_site_ids),
      'existing', true
    )
  );

  return v_invitation_id;
end;
$$;

create function public.rpc_invite_existing_employee(
  p_employee_id uuid,
  p_email text,
  p_role text default 'employee'
)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select private.invite_existing_employee(p_employee_id, p_email, p_role);
$$;

comment on function public.rpc_invite_existing_employee(uuid, text, text) is
  'Privileged (fresh MFA): invite an e-mail address to log in on an existing employee row (kiosk-only person, no login, no open invitation). Managers: role employee, employees they see. Name, code, statute and sites stay the record''s own.';

revoke all on function private.invite_existing_employee(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_invite_existing_employee(uuid, text, text) from public, anon, authenticated, service_role;

grant execute on function public.rpc_invite_existing_employee(uuid, text, text) to authenticated;
