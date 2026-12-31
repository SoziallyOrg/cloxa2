-- private.update_employee: declare v_changed with a typed empty array.
--
-- `supabase db lint` (plpgsql_check) warned "cast text value to text[]" on
-- `v_changed text[] := '{}'` in 20261203120000_onboarding_gaps.sql, which
-- fails CI (--fail-on warning). That migration may already be applied, so it
-- stays untouched; this replaces the function body with the only change being
-- `array[]::text[]`. Behaviour is identical.
--
-- create or replace keeps the owner, the privileges (no grants: only
-- public.rpc_update_employee may call it) and the signature unchanged.

create or replace function private.update_employee(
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
  v_changed text[] := array[]::text[];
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

revoke all on function private.update_employee(uuid, text, text, uuid[]) from public, anon, authenticated, service_role;
