-- Batched schedule read and latest clock event per employee (P55).
--
-- The team board, the week view and the exports asked for one schedule per
-- employee (rpc_schedule_for): 200 employees meant 200 round trips. This adds
-- rpc_schedules_for, which expands the planned blocks of many employees of one
-- organization in a single call. rpc_schedule_for stays (expand/contract).
--
-- Same expansion as private.schedule_for (latest body:
-- 20261211002800_schedule_for_left_at.sql): the schedule version in force per
-- local day, a day override ("exceptions") instead of the weekday pattern, no
-- blocks after employees.left_at, blocks expanded in the organization timezone
-- (so overnight blocks and DST days come out the same). Rows come back per
-- employee, ordered by block start.
--
-- Access, like the single read plus an explicit organization:
-- - the caller needs an active membership in p_organization_id, else
--   not_authorized;
-- - owner, admin and manager need fresh MFA for the whole call, else
--   not_authorized (the single read only refuses per person; here a stale
--   session gets nothing at all);
-- - only employees of that organization the caller may see
--   (private.can_see_employee: self; managed sites; whole org for admin/owner)
--   are expanded. Other ids (another tenant, another site, unknown) are
--   dropped silently, so the call does not confirm that they exist;
-- - at most 500 ids and 93 days per call.
--
-- No table, no policy, no write: it is a read, like rpc_schedule_for.

create function private.schedules_for(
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
    select employee.id as employee_id, employee.left_at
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
    where visible.left_at is null or series.value::date <= visible.left_at
  ),
  versions as (
    select days.employee_id, days.local_day, version.pattern
    from days
    cross join lateral (
      select schedule.pattern
      from public.schedules as schedule
      where schedule.organization_id = p_organization_id
        and schedule.employee_id = days.employee_id
        and schedule.valid_from <= days.local_day
      order by schedule.valid_from desc, schedule.version desc
      limit 1
    ) as version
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

comment on function private.schedules_for(uuid, uuid[], date, date) is
  'Planned blocks per employee and local day for the visible employees among p_employee_ids (max 500, at most 93 days), same expansion as schedule_for. Requires an active membership; owner/admin/manager need fresh MFA.';

create function public.rpc_schedules_for(
  p_organization_id uuid,
  p_employee_ids uuid[],
  p_from date,
  p_to date
)
returns table (employee_id uuid, day date, start_at timestamptz, end_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.schedules_for(p_organization_id, p_employee_ids, p_from, p_to);
$$;

comment on function public.rpc_schedules_for(uuid, uuid[], date, date) is
  'Planned blocks of many visible employees in one call (max 500 ids, 93 days); rpc_schedule_for for one.';

revoke all on function private.schedules_for(uuid, uuid[], date, date)
  from public, anon, authenticated, service_role;
revoke all on function public.rpc_schedules_for(uuid, uuid[], date, date)
  from public, anon, authenticated, service_role;

grant execute on function public.rpc_schedules_for(uuid, uuid[], date, date) to authenticated;

-- Latest clock event per employee (P55) ------------------------------------------------
--
-- The team list showed "Laatste klok" by reading every clock event of the
-- organization over two weeks and keeping the first per person in the app. This
-- returns one row per visible employee instead: the time of their newest event
-- since p_since (any type, as written; corrections are separate events). People
-- without an event since then have no row: the list shows a dash, not "never".
--
-- Same access as rpc_schedules_for: active membership in p_organization_id,
-- fresh MFA for owner/admin/manager, only employees the caller may see
-- (private.can_see_employee; others dropped silently), at most 500 ids.
-- An index probe per employee: clock_events_employee_occurred_at_idx.

create function private.last_clock_events(
  p_organization_id uuid,
  p_employee_ids uuid[],
  p_since timestamptz
)
returns table (employee_id uuid, occurred_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_membership public.memberships;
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

  if p_employee_ids is null
    or pg_catalog.cardinality(p_employee_ids) > 500
    or p_since is null then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  return query
  select visible.id, latest.occurred_at
  from (
    select employee.id
    from (
      select distinct requested.id
      from pg_catalog.unnest(p_employee_ids) as requested (id)
      where requested.id is not null
    ) as ids
    join public.employees as employee
      on employee.id = ids.id
     and employee.organization_id = p_organization_id
    where private.can_see_employee(employee.id)
  ) as visible
  cross join lateral (
    select event.occurred_at
    from public.clock_events as event
    where event.organization_id = p_organization_id
      and event.employee_id = visible.id
      and event.occurred_at >= p_since
    order by event.occurred_at desc, event.id desc
    limit 1
  ) as latest
  order by visible.id;
end;
$$;

comment on function private.last_clock_events(uuid, uuid[], timestamptz) is
  'Newest clock event time since p_since per visible employee among p_employee_ids (max 500). Employees without one have no row. Requires an active membership; owner/admin/manager need fresh MFA.';

create function public.rpc_last_clock_events(
  p_organization_id uuid,
  p_employee_ids uuid[],
  p_since timestamptz
)
returns table (employee_id uuid, occurred_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.last_clock_events(p_organization_id, p_employee_ids, p_since);
$$;

comment on function public.rpc_last_clock_events(uuid, uuid[], timestamptz) is
  'Time of the newest clock event since p_since for each visible employee among p_employee_ids (max 500).';

revoke all on function private.last_clock_events(uuid, uuid[], timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.rpc_last_clock_events(uuid, uuid[], timestamptz)
  from public, anon, authenticated, service_role;

grant execute on function public.rpc_last_clock_events(uuid, uuid[], timestamptz) to authenticated;
