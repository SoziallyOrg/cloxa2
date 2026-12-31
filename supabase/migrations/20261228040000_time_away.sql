-- Someone who leaves and comes back has no planned hours for the time away.
--
-- While someone is out of service schedule_for stops at employees.left_at. Reinstating
-- cleared left_at, so every planned day of the months away came back and the exports
-- showed them as a shortfall. The schedule versions are append-only and right; what was
-- missing is the fact that the person was not there. employees.away_periods keeps it: the
-- days after the last working day up to (not including) the day of the return.
-- schedule_for and schedules_for leave those days out (20261228040001).
--
-- People reinstated before this migration keep an empty list: their left_at is gone.
-- The previous web release does not know the column and keeps working.

alter table public.employees
  add column away_periods datemultirange not null default '{}'::datemultirange;

comment on column public.employees.away_periods is
  'Days between leaving and coming back (reinstate_employee): nothing is planned on them.';

-- Body from 20260929150000_gdpr_retention.sql, plus away_periods.
create or replace function private.reinstate_employee(p_employee_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_target public.memberships;
  v_status text;
  v_today date;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_target := private.require_offboard_scope(v_employee);

  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if v_employee.anonymised_at is not null then
    raise exception using errcode = '55000', message = 'employee_anonymised';
  end if;
  if v_employee.left_at is null then
    raise exception using errcode = '55000', message = 'not_left';
  end if;

  -- The days away: after the last working day, up to today. Empty when the person
  -- comes back the day after the last working day, or sooner.
  v_today := private.org_today(v_employee.organization_id);

  update public.employees as employee
  set left_at = null,
      active = true,
      away_periods = employee.away_periods + pg_catalog.datemultirange(
        pg_catalog.daterange(v_employee.left_at + 1, greatest(v_today, v_employee.left_at + 1))
      )
  where employee.id = v_employee.id;

  if v_target.id is not null and v_target.status = 'suspended' then
    -- Back to where they were: active, unless the invitation was never accepted.
    v_status := case
      when exists (
        select 1
        from public.invitations as invitation
        where invitation.organization_id = v_target.organization_id
          and invitation.membership_id = v_target.id
          and invitation.status = 'linked'
      ) then 'invited'
      else 'active'
    end;

    update public.memberships as member
    set status = v_status
    where member.id = v_target.id;
  end if;

  perform private.write_audit(
    v_employee.organization_id,
    'employee.reinstated',
    'employee',
    v_employee.id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'membership_id', v_target.id,
      'status', v_status
    ))
  );
end;
$$;

revoke all on function private.reinstate_employee(uuid) from public, anon, authenticated, service_role;
