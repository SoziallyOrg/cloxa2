-- private.schedule_for: no planned blocks after an employee's leave date.
--
-- Offboarding (private.offboard_employee) sets employees.left_at and keeps the
-- schedules and site assignments, so schedule_for kept returning planned
-- blocks for every day after someone left. Exports, the team board and the
-- worked-vs-planned counters then showed a planned day (and a negative
-- deviation) on each of those days. Filtering here fixes every caller in one
-- place.
--
-- left_at is the last working day (a local date in the organization
-- timezone), so blocks on left_at itself stay, including a night block that
-- starts on left_at and ends the next morning. Reinstating (left_at = null)
-- brings the planned blocks back; schedule versions are never touched.
-- Exceptions keep their meaning: they only apply to days up to left_at.
--
-- create or replace keeps the owner, the privileges (no grants: only
-- public.rpc_schedule_for may call it) and the signature unchanged. The body
-- is the one from 20260928130000_schedules.sql plus v_left_at.

create or replace function private.schedule_for(p_employee_id uuid, p_from date, p_to date)
returns table (day date, start_at timestamptz, end_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_timezone text;
  v_left_at date;
begin
  if p_employee_id is null or not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception using errcode = '22023', message = 'invalid_range';
  end if;

  select employee.organization_id, organization.timezone, employee.left_at
  into v_organization_id, v_timezone, v_left_at
  from public.employees as employee
  join public.organizations as organization
    on organization.id = employee.organization_id
  where employee.id = p_employee_id;

  return query
  with days as (
    select series.value::date as local_day
    from pg_catalog.generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as series (value)
    where v_left_at is null or series.value::date <= v_left_at
  ),
  versions as (
    select days.local_day, version.pattern
    from days
    cross join lateral (
      select schedule.pattern
      from public.schedules as schedule
      where schedule.organization_id = v_organization_id
        and schedule.employee_id = p_employee_id
        and schedule.valid_from <= days.local_day
      order by schedule.valid_from desc, schedule.version desc
      limit 1
    ) as version
  ),
  blocks as (
    select
      versions.local_day,
      private.schedule_minutes(block.value ->> 'start', false) as start_minutes,
      private.schedule_minutes(block.value ->> 'end', true) as end_minutes
    from versions
    cross join lateral pg_catalog.jsonb_array_elements(
      coalesce(
        (
          select exception_entry.value -> 'blocks'
          from pg_catalog.jsonb_array_elements(
            coalesce(versions.pattern -> 'exceptions', '[]'::jsonb)
          ) as exception_entry
          where exception_entry.value ->> 'date' = pg_catalog.to_char(versions.local_day, 'YYYY-MM-DD')
          limit 1
        ),
        versions.pattern -> (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[
          extract(isodow from versions.local_day)::integer
        ],
        '[]'::jsonb
      )
    ) as block
  ),
  instants as (
    select
      blocks.local_day,
      (blocks.local_day + pg_catalog.make_interval(mins => blocks.start_minutes)) at time zone v_timezone
        as block_start,
      (
        blocks.local_day
        + pg_catalog.make_interval(
          mins => blocks.end_minutes + case when blocks.end_minutes < blocks.start_minutes then 1440 else 0 end
        )
      ) at time zone v_timezone as block_end
    from blocks
  )
  select instants.local_day, instants.block_start, instants.block_end
  from instants
  where instants.block_end > instants.block_start
  order by instants.block_start;
end;
$$;

comment on function private.schedule_for(uuid, date, date) is
  'Planned blocks per local day, expanded in the organization timezone. No blocks after employees.left_at.';

-- Same privileges as before (create or replace keeps them); restated so the
-- function can never end up callable directly.
revoke all on function private.schedule_for(uuid, date, date) from public, anon, authenticated, service_role;
