-- invite_member: an e-mail that belongs to someone who left (suspended
-- membership) is still refused, but with its own message
-- ('already_member_suspended', same error code as 'already_member') so the
-- screen can point to "Terug in dienst". Nothing else changes: this is the
-- 20261211000700 definition with only that check replaced; privileges stay as
-- they were (create or replace keeps them).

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
