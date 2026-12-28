-- What a kiosk shows (ADR 019, amends ADR 005).
--
-- Per tablet, because it depends on where it hangs: at the counter or in the back room.
--   roster_view      'names'   the names only
--                    'status'  and who is working or on a break (the default)
--                    'times'   and how long, today
--   show_own_hours   after a correct PIN: the person's own hours and what needs a look
--
-- The setting is enforced here, not on the tablet: rpc_kiosk_board leaves out the
-- state and the events the setting does not allow, and rpc_kiosk_visit the record.
-- Both read like rpc_kiosk_roster and rpc_kiosk_status, which stay for one release
-- (expand/contract). No hours are worked out here: the events go to the web server,
-- which uses the same rules as the rest of the app (packages/domain).
--
-- Lock order: kiosk_set_display takes the device row, then the audit chain (1001).

alter table public.kiosk_devices
  add column roster_view text not null default 'status',
  add column show_own_hours boolean not null default true,
  add constraint kiosk_devices_roster_view_check
    check (roster_view in ('names', 'status', 'times'));

grant select (roster_view, show_own_hours) on public.kiosk_devices to authenticated, service_role;

-- Effective events of one person since a moment, oldest first --------------------------------

create function private.kiosk_events_since(
  p_organization_id uuid,
  p_employee_id uuid,
  p_since timestamptz,
  -- Whether a fact was corrected is for the person, not for the start screen.
  p_with_source boolean
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'type', event.type,
        'at', event.occurred_at
      ) || case
        when p_with_source then pg_catalog.jsonb_build_object('corrected', event.source = 'correction')
        else '{}'::jsonb
      end
      order by event.occurred_at, event.server_at, event.id
    ),
    '[]'::jsonb
  )
  from public.clock_events as event
  where event.organization_id = p_organization_id
    and event.employee_id = p_employee_id
    and event.occurred_at >= p_since
    and event.type <> 'void'
    and not exists (
      select 1
      from public.clock_events as superseding
      where superseding.supersedes_event_id = event.id
    );
$$;

-- The newest clock_in at or before a moment, or null. Transitions are enforced on every
-- append, so for someone who is clocked in the newest one opened the shift that still runs.
create function private.kiosk_last_clock_in(
  p_organization_id uuid,
  p_employee_id uuid,
  p_until timestamptz
)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select event.occurred_at
  from public.clock_events as event
  where event.organization_id = p_organization_id
    and event.employee_id = p_employee_id
    and event.type = 'clock_in'
    and event.occurred_at <= p_until
    and not exists (
      select 1
      from public.clock_events as superseding
      where superseding.supersedes_event_id = event.id
    )
  order by event.occurred_at desc, event.server_at desc, event.id desc
  limit 1;
$$;

-- The start screen ----------------------------------------------------------------------------

create function private.kiosk_board(p_device_secret text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_device public.kiosk_devices;
  v_organization public.organizations;
  v_site_name text;
  v_day_start timestamptz;
  v_people jsonb;
begin
  v_device := private.kiosk_device_for(p_device_secret);

  if v_device.id is null then
    raise exception using errcode = '42501', message = 'device_unknown';
  end if;

  if v_device.paused_until > pg_catalog.clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'device_paused';
  end if;

  select site.name
  into v_site_name
  from public.sites as site
  where site.organization_id = v_device.organization_id
    and site.id = v_device.site_id
    and site.active;

  if not found then
    raise exception using errcode = 'P0001', message = 'site_inactive';
  end if;

  select organization.*
  into v_organization
  from public.organizations as organization
  where organization.id = v_device.organization_id;

  -- At most one write a minute, however often the tablet refreshes.
  update public.kiosk_devices as device
  set last_seen_at = pg_catalog.clock_timestamp()
  where device.id = v_device.id
    and (device.last_seen_at is null or device.last_seen_at < pg_catalog.clock_timestamp() - interval '1 minute');

  v_day_start := pg_catalog.date_trunc('day', pg_catalog.clock_timestamp() at time zone v_organization.timezone)
    at time zone v_organization.timezone;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'employee_id', person.id,
        'display_name', person.display_name,
        'initials', private.name_initials(person.display_name),
        'has_pin', person.has_pin,
        'state', person.state,
        -- Nothing for a clock that has run for more than 16 hours (LONG_OPEN_SHIFT_MS in
        -- the web app): a forgotten stop is for that person, not for the start screen.
        'events', case
          when v_device.roster_view = 'times'
            and (person.open_since is null or person.open_since > pg_catalog.clock_timestamp() - interval '16 hours')
          then private.kiosk_events_since(
            v_device.organization_id,
            person.id,
            least(v_day_start, person.open_since),
            false
          )
        end
      )
      order by person.display_name, person.id
    ),
    '[]'::jsonb
  )
  into v_people
  from (
    select
      listed.*,
      case
        when v_device.roster_view = 'times' and listed.state <> 'off' then private.kiosk_last_clock_in(
          v_device.organization_id, listed.id, pg_catalog.clock_timestamp()
        )
      end as open_since
    from (
      select
        employee.id,
        employee.display_name,
        exists (select 1 from public.employee_pins as pin where pin.employee_id = employee.id) as has_pin,
        case
          when v_device.roster_view <> 'names' then private.clock_state_after(
            (private.last_effective_event(employee.organization_id, employee.id)).type
          )
        end as state
      from public.employees as employee
      join public.site_assignments as assignment
        on assignment.organization_id = employee.organization_id
       and assignment.employee_id = employee.id
       and assignment.site_id = v_device.site_id
      where employee.organization_id = v_device.organization_id
        and employee.active
        and not exists (
          select 1
          from public.memberships as membership
          where membership.organization_id = employee.organization_id
            and membership.user_id = employee.user_id
            and membership.status = 'suspended'
        )
    ) as listed
  ) as person;

  return pg_catalog.jsonb_build_object(
    'organization_name', v_organization.name,
    'site_name', v_site_name,
    'roster_view', v_device.roster_view,
    'people', v_people
  );
end;
$$;

create function public.rpc_kiosk_board(p_device_secret text)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.kiosk_board(p_device_secret);
$$;

comment on function public.rpc_kiosk_board(text) is
  'Anon with a device secret: the start screen of that tablet. State only with roster_view status or times; the events of today''s shifts only with times.';

-- After the PIN -----------------------------------------------------------------------------------

create function private.kiosk_visit(p_device_secret text, p_employee_id uuid, p_pin text)
returns table (
  ok boolean,
  error_code text,
  tries_left integer,
  retry_after integer,
  state text,
  occurred_at timestamptz,
  record jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_check record;
  v_state text;
  v_show boolean;
  v_timezone text;
  v_week_start timestamptz;
  v_since timestamptz;
  v_started timestamptz;
begin
  select verified.*
  into v_check
  from private.kiosk_verify_pin(p_device_secret, p_employee_id, p_pin) as verified;

  if v_check.o_error is not null then
    return query select false, v_check.o_error, v_check.o_tries_left, v_check.o_retry_after,
      null::text, null::timestamptz, null::jsonb;
    return;
  end if;

  v_state := private.clock_state_after(
    (private.last_effective_event(v_check.o_organization_id, p_employee_id)).type
  );

  select device.show_own_hours, organization.timezone
  into v_show, v_timezone
  from public.kiosk_devices as device
  join public.organizations as organization on organization.id = device.organization_id
  where device.id = v_check.o_device_id;

  if not coalesce(v_show, false) then
    return query select true, null::text, null::integer, null::integer, v_state,
      null::timestamptz, null::jsonb;
    return;
  end if;

  -- This week (from Monday) and at least the last seven days. Never from the middle of a
  -- shift: a stop that came a week late would lose its start, and with it the warning.
  v_week_start := pg_catalog.date_trunc('week', pg_catalog.clock_timestamp() at time zone v_timezone)
    at time zone v_timezone;
  v_since := least(v_week_start, pg_catalog.clock_timestamp() - interval '7 days');
  v_started := private.kiosk_last_clock_in(v_check.o_organization_id, p_employee_id, v_since);
  if v_started is not null and not exists (
    select 1
    from public.clock_events as event
    where event.organization_id = v_check.o_organization_id
      and event.employee_id = p_employee_id
      and event.type = 'clock_out'
      and event.occurred_at >= v_started
      and event.occurred_at < v_since
      and not exists (
        select 1
        from public.clock_events as superseding
        where superseding.supersedes_event_id = event.id
      )
  ) then
    v_since := v_started;
  end if;

  return query select true, null::text, null::integer, null::integer, v_state, null::timestamptz,
    pg_catalog.jsonb_build_object(
      'week_start', v_week_start,
      'events', private.kiosk_events_since(v_check.o_organization_id, p_employee_id, v_since, true)
    );
end;
$$;

create function public.rpc_kiosk_visit(p_device_secret text, p_employee_id uuid, p_pin text)
returns table (
  ok boolean,
  error_code text,
  tries_left integer,
  retry_after integer,
  state text,
  occurred_at timestamptz,
  record jsonb
)
language sql
volatile
security definer
set search_path = ''
as $$
  select * from private.kiosk_visit(p_device_secret, p_employee_id, p_pin);
$$;

comment on function public.rpc_kiosk_visit(text, uuid, text) is
  'Anon with a device secret and the employee''s PIN: current clock state and, when the tablet shows own hours, that person''s events of this week.';

-- The setting ----------------------------------------------------------------------------------------

create function private.kiosk_set_display(
  p_device_id uuid,
  p_roster_view text,
  p_show_own_hours boolean
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_device public.kiosk_devices;
begin
  -- Unlocked read first: who may touch this device depends on its organization.
  select device.*
  into v_device
  from public.kiosk_devices as device
  where device.id = p_device_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  perform private.require_kiosk_admin(v_device.organization_id);

  if p_roster_view is null
    or p_roster_view not in ('names', 'status', 'times')
    or p_show_own_hours is null
  then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  select device.*
  into v_device
  from public.kiosk_devices as device
  where device.id = p_device_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if v_device.status <> 'active' then
    raise exception using errcode = '22023', message = 'device_revoked';
  end if;

  -- Saving without a change is no fact for the log.
  if v_device.roster_view = p_roster_view and v_device.show_own_hours = p_show_own_hours then
    return;
  end if;

  update public.kiosk_devices as device
  set roster_view = p_roster_view,
      show_own_hours = p_show_own_hours
  where device.id = v_device.id;

  perform private.write_audit(
    v_device.organization_id,
    'kiosk.display_changed',
    'kiosk_device',
    v_device.id,
    pg_catalog.jsonb_build_object(
      'site_id', v_device.site_id,
      'roster_view', p_roster_view,
      'show_own_hours', p_show_own_hours
    )
  );
end;
$$;

create function public.rpc_kiosk_set_display(
  p_device_id uuid,
  p_roster_view text,
  p_show_own_hours boolean
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.kiosk_set_display(p_device_id, p_roster_view, p_show_own_hours);
$$;

comment on function public.rpc_kiosk_set_display(uuid, text, boolean) is
  'Owner/admin with fresh MFA: what a kiosk shows. Audited.';

-- Grants ------------------------------------------------------------------------------------------------

revoke all on function private.kiosk_events_since(uuid, uuid, timestamptz, boolean) from public, anon, authenticated, service_role;
revoke all on function private.kiosk_last_clock_in(uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.kiosk_board(text) from public, anon, authenticated, service_role;
revoke all on function private.kiosk_visit(text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.kiosk_set_display(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.rpc_kiosk_board(text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_kiosk_visit(text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.rpc_kiosk_set_display(uuid, text, boolean) from public, anon, authenticated, service_role;

-- The tablet has no login; a login in the same browser changes nothing.
grant execute on function public.rpc_kiosk_board(text) to anon, authenticated;
grant execute on function public.rpc_kiosk_visit(text, uuid, text) to anon, authenticated;
grant execute on function public.rpc_kiosk_set_display(uuid, text, boolean) to authenticated;
