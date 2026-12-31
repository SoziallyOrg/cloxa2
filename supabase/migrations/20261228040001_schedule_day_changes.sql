-- A one-day change is not a new weekly schedule.
--
-- "Vrij" or other hours for one day is stored as a schedule version that starts on that day
-- and holds a copy of the weekly pattern plus an exception for the day. schedule_for took it
-- for a new weekly schedule, so a weekly schedule saved later with an EARLIER start date
-- silently stopped counting on that day. schedules.day_change says which kind a version is:
--
-- - a weekly version (day_change false) counts from valid_from until the next weekly one;
-- - a day change counts for the day valid_from only, over whatever weekly version is in
--   force there; the newest one for that day wins. The rest of its pattern is not read.
--
-- An exception inside a weekly version (saved by earlier releases) still counts, unless there
-- is a day change for that day. Versions stay append-only.
--
-- Also here: schedule_for and schedules_for plan nothing on employees.away_periods
-- (20261228040000), and set_schedule has the role rule of manager_correct: a manager plans
-- employees and people without a login, not themselves, another manager, an admin or an owner.
--
-- Expand: the previous web release calls rpc_set_schedule with three arguments, which the new
-- function takes (p_day_change defaults to false: such a day change counts as before).

alter table public.schedules
  add column day_change boolean not null default false;

comment on column public.schedules.day_change is
  'True: only the exception for the day valid_from counts (one day off or other hours). False: a weekly schedule from valid_from on.';

-- Label the day changes made so far: an exception on the start day itself and the weekly
-- pattern that was in force when it was saved. No fact changes, only the new column is filled;
-- the append-only trigger is off for this one statement (the table lock keeps others out).
-- schedules is not hash-chained. Closed organizations stay as they are: nothing is planned
-- there any more, and the trigger that refuses writes for them stays on.
do $$
begin
  -- chain-guard: allow schedules has no hash chain; fills the new column day_change, once
  alter table public.schedules disable trigger schedules_reject_update_delete;

  update public.schedules as schedule
  set day_change = true
  where (schedule.pattern -> 'exceptions') @> pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('date', pg_catalog.to_char(schedule.valid_from, 'YYYY-MM-DD'))
    )
    and (schedule.pattern - 'exceptions') = coalesce(
      (
        select earlier.pattern - 'exceptions'
        from public.schedules as earlier
        where earlier.organization_id = schedule.organization_id
          and earlier.employee_id = schedule.employee_id
          and earlier.version < schedule.version
          and earlier.valid_from <= schedule.valid_from
        order by earlier.valid_from desc, earlier.version desc
        limit 1
      ),
      '{}'::jsonb
    )
    and not exists (
      select 1
      from public.organizations as organization
      where organization.id = schedule.organization_id
        and organization.closed_at is not null
    );

  alter table public.schedules enable trigger schedules_reject_update_delete;
end;
$$;

-- rpc_set_schedule ------------------------------------------------------------------------------

drop function public.rpc_set_schedule(uuid, date, jsonb);
drop function private.set_schedule(uuid, date, jsonb);

-- Body from 20260928130000_schedules.sql, plus p_day_change and the role rule.
create function private.set_schedule(
  p_employee_id uuid,
  p_valid_from date,
  p_pattern jsonb,
  p_day_change boolean default false
)
returns public.schedules
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_employee_user_id uuid;
  v_membership public.memberships;
  v_target_role text;
  v_schedule public.schedules;
begin
  select employee.organization_id, employee.user_id
  into v_organization_id, v_employee_user_id
  from public.employees as employee
  where employee.id = p_employee_id
    and employee.active;

  -- Unknown, inactive and foreign employees look the same.
  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_organization_id);

  -- Managers only reach employees on a managed site; owners and admins the org.
  if not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The role rule of manager_correct: a manager plans employees (or people without a
  -- login) only, never themselves. No role oracle: every refusal is not_authorized.
  if v_membership.role = 'manager' and v_employee_user_id is not null then
    select member.role
    into v_target_role
    from public.memberships as member
    where member.organization_id = v_organization_id
      and member.user_id = v_employee_user_id;

    if v_employee_user_id = (select auth.uid()) or coalesce(v_target_role, 'employee') <> 'employee' then
      raise exception using errcode = '42501', message = 'not_authorized';
    end if;
  end if;

  if p_valid_from is null
    or p_valid_from < current_date - 366
    or p_valid_from > current_date + 731
  then
    raise exception using errcode = '22023', message = 'invalid_valid_from';
  end if;

  if not coalesce(private.is_valid_schedule_pattern(p_pattern), false) then
    raise exception using errcode = '22023', message = 'invalid_schedule_pattern';
  end if;

  -- A one-day change speaks for its own day only, so it has to say something about it.
  if coalesce(p_day_change, false) and not coalesce(
    (p_pattern -> 'exceptions') @> pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('date', pg_catalog.to_char(p_valid_from, 'YYYY-MM-DD'))
    ),
    false
  ) then
    raise exception using errcode = '22023', message = 'invalid_schedule_pattern';
  end if;

  -- Two concurrent versions for one employee collide on the unique version
  -- key instead of silently tying.
  insert into public.schedules (
    organization_id, employee_id, version, valid_from, pattern, day_change, notified_at, created_by
  )
  values (
    v_organization_id,
    p_employee_id,
    coalesce((
      select pg_catalog.max(existing.version)
      from public.schedules as existing
      where existing.organization_id = v_organization_id
        and existing.employee_id = p_employee_id
    ), 0) + 1,
    p_valid_from,
    p_pattern,
    coalesce(p_day_change, false),
    pg_catalog.clock_timestamp(),
    (select auth.uid())
  )
  returning * into v_schedule;

  perform private.write_audit(
    v_organization_id,
    'schedule.set',
    'schedule',
    v_schedule.id,
    pg_catalog.jsonb_build_object(
      'employee_id', p_employee_id,
      'version', v_schedule.version,
      'valid_from', v_schedule.valid_from
    )
  );

  return v_schedule;
end;
$$;

create function public.rpc_set_schedule(
  p_employee_id uuid,
  p_valid_from date,
  p_pattern jsonb,
  p_day_change boolean default false
)
returns public.schedules
language sql
volatile
security definer
set search_path = ''
as $$
  select * from private.set_schedule(p_employee_id, p_valid_from, p_pattern, p_day_change);
$$;

comment on function public.rpc_set_schedule(uuid, date, jsonb, boolean) is
  'Privileged (fresh MFA): append a schedule version for a visible employee; with p_day_change only for the day p_valid_from. A manager only for employees and people without a login, never for themselves.';

-- Planned blocks --------------------------------------------------------------------------------

-- Body from 20261211002800_schedule_for_left_at.sql, plus day changes and away_periods.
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
  v_away datemultirange;
begin
  if p_employee_id is null or not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception using errcode = '22023', message = 'invalid_range';
  end if;

  select employee.organization_id, organization.timezone, employee.left_at, employee.away_periods
  into v_organization_id, v_timezone, v_left_at, v_away
  from public.employees as employee
  join public.organizations as organization
    on organization.id = employee.organization_id
  where employee.id = p_employee_id;

  return query
  with days as (
    select series.value::date as local_day
    from pg_catalog.generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as series (value)
    where (v_left_at is null or series.value::date <= v_left_at)
      and not v_away @> series.value::date
  ),
  versions as (
    select days.local_day, weekly.pattern, day_change.pattern as day_pattern
    from days
    left join lateral (
      select schedule.pattern
      from public.schedules as schedule
      where schedule.organization_id = v_organization_id
        and schedule.employee_id = p_employee_id
        and schedule.valid_from <= days.local_day
        and not schedule.day_change
      order by schedule.valid_from desc, schedule.version desc
      limit 1
    ) as weekly on true
    left join lateral (
      select schedule.pattern
      from public.schedules as schedule
      where schedule.organization_id = v_organization_id
        and schedule.employee_id = p_employee_id
        and schedule.valid_from = days.local_day
        and schedule.day_change
      order by schedule.version desc
      limit 1
    ) as day_change on true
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
            coalesce(versions.day_pattern -> 'exceptions', '[]'::jsonb)
          ) as exception_entry
          where exception_entry.value ->> 'date' = pg_catalog.to_char(versions.local_day, 'YYYY-MM-DD')
          limit 1
        ),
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
  'Planned blocks per local day, expanded in the organization timezone. No blocks after employees.left_at or on employees.away_periods.';

-- Body from 20261215000100_batch_reads.sql, with the same two changes.
create or replace function private.schedules_for(
  p_organization_id uuid,
  p_employee_ids uuid[],
  p_from date,
  p_to date
)
returns table (employee_id uuid, day date, start_at timestamptz, end_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_membership public.memberships;
  v_timezone text;
begin
  if p_organization_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.current_membership(p_organization_id);
  if v_membership.id is null
    or (
      v_membership.role in ('owner', 'admin', 'manager')
      and not (select private.has_fresh_mfa())
    ) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if p_employee_ids is null or pg_catalog.cardinality(p_employee_ids) > 500 then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception using errcode = '22023', message = 'invalid_range';
  end if;

  select organization.timezone
  into v_timezone
  from public.organizations as organization
  where organization.id = p_organization_id;

  return query
  with visible as (
    select employee.id as employee_id, employee.left_at, employee.away_periods
    from (
      select distinct requested.id
      from pg_catalog.unnest(p_employee_ids) as requested (id)
      where requested.id is not null
    ) as ids
    join public.employees as employee
      on employee.id = ids.id
     and employee.organization_id = p_organization_id
    where private.can_see_employee(employee.id)
  ),
  days as (
    select visible.employee_id, series.value::date as local_day
    from visible
    cross join lateral pg_catalog.generate_series(p_from::timestamp, p_to::timestamp, interval '1 day')
      as series (value)
    where (visible.left_at is null or series.value::date <= visible.left_at)
      and not visible.away_periods @> series.value::date
  ),
  versions as (
    select days.employee_id, days.local_day, weekly.pattern, day_change.pattern as day_pattern
    from days
    left join lateral (
      select schedule.pattern
      from public.schedules as schedule
      where schedule.organization_id = p_organization_id
        and schedule.employee_id = days.employee_id
        and schedule.valid_from <= days.local_day
        and not schedule.day_change
      order by schedule.valid_from desc, schedule.version desc
      limit 1
    ) as weekly on true
    left join lateral (
      select schedule.pattern
      from public.schedules as schedule
      where schedule.organization_id = p_organization_id
        and schedule.employee_id = days.employee_id
        and schedule.valid_from = days.local_day
        and schedule.day_change
      order by schedule.version desc
      limit 1
    ) as day_change on true
  ),
  blocks as (
    select
      versions.employee_id,
      versions.local_day,
      private.schedule_minutes(block.value ->> 'start', false) as start_minutes,
      private.schedule_minutes(block.value ->> 'end', true) as end_minutes
    from versions
    cross join lateral pg_catalog.jsonb_array_elements(
      coalesce(
        (
          select exception_entry.value -> 'blocks'
          from pg_catalog.jsonb_array_elements(
            coalesce(versions.day_pattern -> 'exceptions', '[]'::jsonb)
          ) as exception_entry
          where exception_entry.value ->> 'date' = pg_catalog.to_char(versions.local_day, 'YYYY-MM-DD')
          limit 1
        ),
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
      blocks.employee_id,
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
  select instants.employee_id, instants.local_day, instants.block_start, instants.block_end
  from instants
  where instants.block_end > instants.block_start
  order by instants.employee_id, instants.block_start;
end;
$$;

revoke all on function private.set_schedule(uuid, date, jsonb, boolean) from public, anon, authenticated, service_role;
revoke all on function private.schedule_for(uuid, date, date) from public, anon, authenticated, service_role;
revoke all on function private.schedules_for(uuid, uuid[], date, date) from public, anon, authenticated, service_role;
revoke all on function public.rpc_set_schedule(uuid, date, jsonb, boolean) from public, anon, authenticated, service_role;

grant execute on function public.rpc_set_schedule(uuid, date, jsonb, boolean) to authenticated;
