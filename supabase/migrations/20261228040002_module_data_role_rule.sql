-- set_employee_module_data gets the role rule of manager_correct (and, since
-- 20261228040001, of set_schedule): a manager changes the module data of employees and people
-- without a login only, never their own or that of another manager, an admin or an owner on
-- their site. Owners and admins keep what they could do. Same signature.

-- Body from 20260929190000_modules_fixes.sql, plus the role rule.
create or replace function private.set_employee_module_data(p_employee_id uuid, p_module text, p_data jsonb)
returns public.employee_module_data
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_membership public.memberships;
  v_target_role text;
  v_old jsonb;
  v_row public.employee_module_data;
  v_metadata jsonb;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_employee.organization_id);
  if not private.can_see_employee(v_employee.id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The role rule of manager_correct: a manager changes employees (or people without a
  -- login) only, never themselves. No role oracle: every refusal is not_authorized.
  if v_membership.role = 'manager' and v_employee.user_id is not null then
    select member.role
    into v_target_role
    from public.memberships as member
    where member.organization_id = v_employee.organization_id
      and member.user_id = v_employee.user_id;

    if v_employee.user_id = (select auth.uid()) or coalesce(v_target_role, 'employee') <> 'employee' then
      raise exception using errcode = '42501', message = 'not_authorized';
    end if;
  end if;

  if not private.is_module_id(p_module) then
    raise exception using errcode = '22023', message = 'invalid_module';
  end if;
  if not private.module_enabled(v_employee.organization_id, p_module) then
    raise exception using errcode = '22023', message = 'module_disabled';
  end if;
  if not (v_employee.statute = any (private.module_statutes(p_module))) then
    raise exception using errcode = '22023', message = 'module_not_applicable';
  end if;
  if v_employee.anonymised_at is not null then
    raise exception using errcode = '22023', message = 'employee_anonymised';
  end if;
  if not private.is_module_payload(p_data) then
    raise exception using errcode = '22023', message = 'invalid_data';
  end if;
  -- Company names and references end up in exports and CSV cells.
  if p_module = 'interim' and (
    coalesce(p_data ->> 'agency_name', '') ~ '[\x01-\x1f\x7f]'
    or coalesce(p_data ->> 'agency_reference', '') ~ '[\x01-\x1f\x7f]'
  ) then
    raise exception using errcode = '22023', message = 'invalid_data';
  end if;

  -- Under the row lock, so the old value in the log is the one replaced.
  select module_data.data
  into v_old
  from public.employee_module_data as module_data
  where module_data.organization_id = v_employee.organization_id
    and module_data.employee_id = v_employee.id
    and module_data.module = p_module
  for update;

  insert into public.employee_module_data as module_data (organization_id, employee_id, module, data, updated_by)
  values (v_employee.organization_id, v_employee.id, p_module, p_data, (select auth.uid()))
  on conflict (organization_id, employee_id, module) do update
  set data = excluded.data,
      updated_by = excluded.updated_by,
      updated_at = pg_catalog.clock_timestamp()
  returning * into v_row;

  v_metadata := pg_catalog.jsonb_build_object(
    'employee_id', v_employee.id,
    'module', p_module,
    'field_keys', coalesce(
      (select pg_catalog.jsonb_agg(data_key.name order by data_key.name)
       from pg_catalog.jsonb_object_keys(p_data) as data_key (name)),
      '[]'::jsonb
    ),
    'old_sha256', private.jsonb_sha256(v_old),
    'new_sha256', private.jsonb_sha256(p_data)
  );
  if p_module = 'interim' then
    v_metadata := v_metadata || pg_catalog.jsonb_build_object(
      'agency_name_old', v_old ->> 'agency_name',
      'agency_name_new', p_data ->> 'agency_name'
    );
  end if;

  perform private.write_audit(
    v_employee.organization_id,
    'employee.module_data_updated',
    'employee',
    v_employee.id,
    v_metadata
  );

  return v_row;
end;
$$;

revoke all on function private.set_employee_module_data(uuid, text, jsonb) from public, anon, authenticated, service_role;
