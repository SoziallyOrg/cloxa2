-- The team's schedule for Excel leaves a row in the activity log, like a download of the hours
-- (owner's decision, 2026-12-31).
--
-- The web server builds that file from what the caller may read (RLS) and calls this first: no row,
-- no file. The row holds the period and the choices (ids of the location and person, the statute), never names.
-- At most 20 an hour per person and organization (private.own_action_capped): the row is permanent.

create function private.record_schedule_export(
  p_org uuid,
  p_period_from date,
  p_period_to date,
  p_site_id uuid,
  p_employee_id uuid,
  p_statute text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform private.require_privileged(p_org);

  -- The page shows four weeks at most.
  if p_period_from is null
    or p_period_to is null
    or p_period_to < p_period_from
    or p_period_to - p_period_from > 27
  then
    raise exception using errcode = '22023', message = 'invalid_period';
  end if;

  if p_statute is not null and not coalesce(private.is_valid_statute(p_statute), false) then
    raise exception using errcode = '22023', message = 'invalid_statute';
  end if;

  -- One answer for "does not exist", "of another organization" and a person who is not yours. A
  -- manager may name any location of the organization, as on the page: the file holds only the
  -- people they may see.
  if (
      p_site_id is not null
      and not exists (
        select 1
        from public.sites as site
        where site.id = p_site_id
          and site.organization_id = p_org
      )
    )
    or (
      p_employee_id is not null
      and not exists (
        select 1
        from public.employees as employee
        where employee.id = p_employee_id
          and employee.organization_id = p_org
          and private.can_see_employee(employee.id)
      )
    )
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if private.own_action_capped(p_org, p_org, 'export.schedule_downloaded') then
    raise exception using errcode = '54000', message = 'export_rate_limited';
  end if;

  perform private.write_audit(
    p_org,
    'export.schedule_downloaded',
    'organization',
    p_org,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'period_from', p_period_from,
      'period_to', p_period_to,
      'site_id', p_site_id,
      'employee_id', p_employee_id,
      'statute', p_statute,
      'format', 'csv'
    ))
  );
end;
$$;

create function public.rpc_record_schedule_export(
  p_org uuid,
  p_period_from date,
  p_period_to date,
  p_site_id uuid default null,
  p_employee_id uuid default null,
  p_statute text default null
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.record_schedule_export(
    p_org, p_period_from, p_period_to, p_site_id, p_employee_id, p_statute
  );
$$;

comment on function public.rpc_record_schedule_export(uuid, date, date, uuid, uuid, text) is
  'Privileged (fresh MFA): audit a download of the team''s schedule (at most four weeks). Call before the file is handed over.';

revoke all on function private.record_schedule_export(uuid, date, date, uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_record_schedule_export(uuid, date, date, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.rpc_record_schedule_export(uuid, date, date, uuid, uuid, text) to authenticated;
