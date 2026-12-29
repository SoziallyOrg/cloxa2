-- private.my_status runs on every page of the app. For somebody clocked in it took the maximum
-- over all their clock-ins ever; it now reads backwards from the newest one, with the index
-- (organization_id, employee_id, occurred_at), and stops at the first that still counts. Same
-- answer. private.last_effective_event already reads that way.
--
-- Body: 20260928120300_clock_events.sql, only that subquery changed. No locks.

create or replace function private.my_status()
returns table (
  organization_id uuid,
  employee_id uuid,
  state text,
  last_event_id uuid,
  last_event_type text,
  last_event_site_id uuid,
  last_event_occurred_at timestamptz,
  open_shift_started_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    employee.organization_id,
    employee.id,
    private.clock_state_after(last_event.type),
    last_event.id,
    last_event.type,
    last_event.site_id,
    last_event.occurred_at,
    case
      when private.clock_state_after(last_event.type) <> 'off' then (
        select clock_in.occurred_at
        from public.clock_events as clock_in
        where clock_in.organization_id = employee.organization_id
          and clock_in.employee_id = employee.id
          and clock_in.type = 'clock_in'
          and not exists (
            select 1
            from public.clock_events as superseding
            where superseding.supersedes_event_id = clock_in.id
          )
        order by clock_in.occurred_at desc
        limit 1
      )
    end
  from public.employees as employee
  join public.memberships as membership
    on membership.organization_id = employee.organization_id
   and membership.user_id = employee.user_id
  left join lateral private.last_effective_event(employee.organization_id, employee.id) as last_event
    on true
  where employee.user_id = (select auth.uid())
    and employee.active
    and membership.status = 'active'
  order by employee.organization_id;
$$;
