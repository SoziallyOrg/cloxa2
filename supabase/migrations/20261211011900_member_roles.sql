-- Member roles and manager sites (ADR 014): change them after the invitation.
--
-- 1. rpc_set_manager_sites: owner/admin replace the sites a manager manages
--    (membership site_assignments). At least one active site. Audited as
--    'member.sites_changed' with site ids only.
-- 2. rpc_change_member_role: owner/admin change the role of an active member.
--    Hierarchy (owner decision 2026-12-10): the owner sets admin, manager or
--    employee but never owner; an admin only switches employee <-> manager;
--    managers never change roles; nobody changes their own role; an owner is
--    untouchable (ownership transfer is an operator job, not in the app).
--    Promotion to manager seeds the sites from the person's own site list (at
--    least one active site). A drop in rank (admin/manager down) deletes the
--    manager's membership sites in the same transaction and ends all their
--    sessions, so old AAL2 rights stop at once. Audited as 'member.role_changed'
--    with ids and old/new role only.
-- Both: fresh MFA (private.require_privileged), at most 60 per actor per hour,
-- another organization is "not_authorized". The role itself is always read
-- from memberships, never from the token, so a change applies immediately.

-- 1. rpc_set_manager_sites ----------------------------------------------------------------------

create function private.set_manager_sites(p_employee_id uuid, p_site_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_caller public.memberships;
  v_employee public.employees;
  v_target public.memberships;
  v_sites uuid[];
  v_current uuid[];
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_caller := private.require_privileged(v_employee.organization_id);

  -- Managers never change who manages what.
  if v_caller.role not in ('owner', 'admin') then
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
        and recent.action = 'member.sites_changed'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'update_rate_limited';
  end if;

  -- The state is decided on the locked rows.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if v_employee.user_id is null then
    raise exception using errcode = '22023', message = 'employee_has_no_login';
  end if;

  select member.*
  into v_target
  from public.memberships as member
  where member.organization_id = v_employee.organization_id
    and member.user_id = v_employee.user_id
  for update;

  if not found or v_target.status <> 'active' then
    raise exception using errcode = '55000', message = 'member_not_active';
  end if;

  if v_target.role <> 'manager' then
    raise exception using errcode = '22023', message = 'not_a_manager';
  end if;

  -- Active sites of this organization only; invalid_input or invalid_site.
  v_sites := private.checked_site_ids(v_employee.organization_id, p_site_ids);

  if cardinality(v_sites) = 0 then
    raise exception using errcode = '22023', message = 'site_required';
  end if;

  select coalesce(pg_catalog.array_agg(assigned.site_id order by assigned.site_id), '{}')
  into v_current
  from public.site_assignments as assigned
  where assigned.organization_id = v_employee.organization_id
    and assigned.membership_id = v_target.id;

  if v_current = v_sites then
    return;
  end if;

  delete from public.site_assignments as assigned
  where assigned.organization_id = v_employee.organization_id
    and assigned.membership_id = v_target.id
    and assigned.site_id <> all (v_sites);

  insert into public.site_assignments (organization_id, site_id, membership_id)
  select v_employee.organization_id, requested.site_id, v_target.id
  from pg_catalog.unnest(v_sites) as requested (site_id)
  on conflict (organization_id, site_id, membership_id) do nothing;

  -- Ids only: no names in the audit trail.
  perform private.write_audit(
    v_employee.organization_id,
    'member.sites_changed',
    'membership',
    v_target.id,
    pg_catalog.jsonb_build_object(
      'employee_id', p_employee_id,
      'previous_site_ids', pg_catalog.to_jsonb(v_current),
      'site_ids', pg_catalog.to_jsonb(v_sites)
    )
  );
end;
$$;

create function public.rpc_set_manager_sites(p_employee_id uuid, p_site_ids uuid[])
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.set_manager_sites(p_employee_id, p_site_ids);
$$;

comment on function public.rpc_set_manager_sites(uuid, uuid[]) is
  'Owner/admin (fresh MFA): replace the active sites an active manager manages (at least one). Audited with site ids only.';

-- 2. rpc_change_member_role ---------------------------------------------------------------------

create function private.change_member_role(p_employee_id uuid, p_role text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_caller public.memberships;
  v_employee public.employees;
  v_target public.memberships;
  v_rank_old integer;
  v_rank_new integer;
  v_sites uuid[];
  v_metadata jsonb;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_caller := private.require_privileged(v_employee.organization_id);

  -- Managers never change roles.
  if v_caller.role not in ('owner', 'admin') then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- Nobody changes their own role (also stops the last admin from demoting
  -- themselves).
  if v_employee.user_id = (select auth.uid()) then
    raise exception using errcode = '42501', message = 'self_change_not_allowed';
  end if;

  -- 'owner' is not on the list: ownership is never granted here.
  if p_role is null or p_role not in ('admin', 'manager', 'employee') then
    raise exception using errcode = '22023', message = 'invalid_role';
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
        and recent.action = 'member.role_changed'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'update_rate_limited';
  end if;

  -- The hierarchy and the state are decided on the locked rows.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if v_employee.user_id is null then
    raise exception using errcode = '22023', message = 'employee_has_no_login';
  end if;

  select member.*
  into v_target
  from public.memberships as member
  where member.organization_id = v_employee.organization_id
    and member.user_id = v_employee.user_id
  for update;

  if not found then
    raise exception using errcode = '55000', message = 'member_not_active';
  end if;

  -- An owner can never be changed, so an organization cannot lose its last owner
  -- here. Only the owner grants or removes admin.
  if v_target.role = 'owner'
    or (v_caller.role = 'admin' and v_target.role = 'admin')
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;
  if v_caller.role = 'admin' and p_role = 'admin' then
    raise exception using errcode = '42501', message = 'role_not_allowed';
  end if;

  if v_employee.anonymised_at is not null then
    raise exception using errcode = '22023', message = 'employee_anonymised';
  end if;
  if v_employee.left_at is not null then
    raise exception using errcode = '55000', message = 'employee_left';
  end if;
  if v_target.status <> 'active' or not v_employee.active then
    raise exception using errcode = '55000', message = 'member_not_active';
  end if;

  if v_target.role = p_role then
    return;
  end if;

  v_rank_old := case v_target.role when 'admin' then 3 when 'manager' then 2 else 1 end;
  v_rank_new := case p_role when 'admin' then 3 when 'manager' then 2 else 1 end;

  -- Managed sites only mean something for a manager: whatever the new role,
  -- start from none and seed a manager's from the person's own sites.
  delete from public.site_assignments as assigned
  where assigned.organization_id = v_employee.organization_id
    and assigned.membership_id = v_target.id;

  v_metadata := pg_catalog.jsonb_build_object(
    'employee_id', p_employee_id,
    'from', v_target.role,
    'to', p_role
  );

  if p_role = 'manager' then
    select coalesce(pg_catalog.array_agg(distinct assigned.site_id order by assigned.site_id), '{}')
    into v_sites
    from public.site_assignments as assigned
    join public.sites as site
      on site.organization_id = assigned.organization_id
     and site.id = assigned.site_id
     and site.active
    where assigned.organization_id = v_employee.organization_id
      and assigned.employee_id = p_employee_id;

    -- A manager without a site would manage no one.
    if cardinality(v_sites) = 0 then
      raise exception using errcode = '22023', message = 'site_required';
    end if;

    insert into public.site_assignments (organization_id, site_id, membership_id)
    select v_employee.organization_id, seeded.site_id, v_target.id
    from pg_catalog.unnest(v_sites) as seeded (site_id);

    v_metadata := v_metadata || pg_catalog.jsonb_build_object('site_ids', pg_catalog.to_jsonb(v_sites));
  end if;

  update public.memberships as member
  set role = p_role
  where member.id = v_target.id;

  -- Ids and the old and new role only: no names in the audit trail.
  perform private.write_audit(
    v_employee.organization_id,
    'member.role_changed',
    'membership',
    v_target.id,
    v_metadata
  );

  -- A drop in rank ends all sessions of the login as defence in depth: the
  -- role is read from memberships (no token claim), but a session that was
  -- opened with a higher role should not outlive it.
  if v_rank_new < v_rank_old then
    perform private.sign_out_everywhere(p_employee_id);
  end if;
end;
$$;

create function public.rpc_change_member_role(p_employee_id uuid, p_role text)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.change_member_role(p_employee_id, p_role);
$$;

comment on function public.rpc_change_member_role(uuid, text) is
  'Owner/admin (fresh MFA): change the role of an active member. Owner sets admin/manager/employee; admin only employee<->manager; never owner, never yourself. Promotion to manager seeds sites; a drop in rank deletes managed sites and signs the person out everywhere. Audited.';

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.set_manager_sites(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.change_member_role(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_set_manager_sites(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.rpc_change_member_role(uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.rpc_set_manager_sites(uuid, uuid[]) to authenticated;
grant execute on function public.rpc_change_member_role(uuid, text) to authenticated;
