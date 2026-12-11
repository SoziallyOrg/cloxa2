-- Rate limits for employee clocking and correction requests (audit finding:
-- every event and request is a permanent hash-chained row, and nothing capped
-- how fast one employee could create them).
--
--   - append_live_event, source 'app' only: 12 live presses (app, not offline)
--     in 10 minutes refuse with 54000 'clock_rate_limited'. Counted under the
--     employee lock (1003) that is already held, after the idempotent replay
--     (a retry of an accepted press still gets its event). The kiosk is not
--     counted and not limited; corrections and voids never count.
--   - clock_offline: its own caps of 100 offline events per hour and 300 per 24 hours (a queue of a
--     few days is far below), also 54000 'clock_rate_limited'. Raised before
--     anything is written, so the client keeps the entry and retries on its
--     normal 60 s cadence instead of dropping it.
--   - request_correction: 20 manual requests created per hour (withdrawn ones
--     included), 54000 'correction_rate_limited'. The offline sync counts its
--     own requests apart (20 per hour): a late event is still recorded without
--     its adjust request, an 'add' for an event that does not fit is refused
--     with 54000 like the event cap. The employee lock is now taken here too
--     (order 1003 -> 1001), which also makes the pending cap race-free.
--   - Index (organization_id, employee_id, server_at) for the counts.
-- The functions below are the current bodies (modules / manager_corrections /
-- offline_skew_adjust) plus the checks above; nothing else changes.

create index clock_events_employee_server_at_idx
  on public.clock_events (organization_id, employee_id, server_at);

-- Requests the offline sync created for this employee in the last hour.
create function private.offline_requests_last_hour(p_organization_id uuid, p_employee_id uuid, p_now timestamptz)
returns bigint
language sql
stable
set search_path = ''
as $$
  select pg_catalog.count(*)
  from public.correction_requests as created
  where created.organization_id = p_organization_id
    and created.employee_id = p_employee_id
    and created.offline
    and created.created_at > p_now - interval '1 hour';
$$;

-- 1. Live clocking -----------------------------------------------------------------------

create or replace function private.append_live_event(
  p_organization_id uuid,
  p_employee_id uuid,
  p_site_id uuid,
  p_type text,
  p_idempotency_key uuid,
  p_client_captured_at timestamptz,
  p_source text,
  p_actor_user_id uuid,
  p_device_id uuid,
  p_work_location text
)
returns public.clock_events
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_existing public.clock_events;
  v_last public.clock_events;
  v_state text;
  v_event public.clock_events;
  v_now timestamptz;
  v_metadata jsonb;
  v_recent integer;
begin
  if p_source is null or p_source not in ('app', 'kiosk') then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;
  perform private.check_work_location(p_type, p_work_location);

  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(p_employee_id::text));

  -- Idempotent replay: checked under the employee lock, so a concurrent retry
  -- waits for the first attempt and then returns its event.
  select event.*
  into v_existing
  from public.clock_events as event
  where event.organization_id = p_organization_id
    and event.employee_id = p_employee_id
    and event.idempotency_key = p_idempotency_key;

  if found then
    if v_existing.type <> p_type or v_existing.site_id <> p_site_id then
      raise exception using errcode = '22023', message = 'idempotency_key_reused';
    end if;
    return v_existing;
  end if;

  -- Rate limit, app only (the kiosk is a shared tablet with its own PIN limits),
  -- and after the replay so a retry of an accepted press still gets its event.
  -- Live app presses only: offline syncs have their own cap in clock_offline,
  -- and corrections/voids (source 'correction') never count. 12 in 10 minutes is
  -- three full shifts with breaks; nobody presses that by hand.
  if p_source = 'app' then
    select pg_catalog.count(*)
    into v_recent
    from public.clock_events as event
    where event.organization_id = p_organization_id
      and event.employee_id = p_employee_id
      and event.source = 'app'
      and not event.offline
      and event.type in ('clock_in', 'clock_out', 'break_start', 'break_end')
      and event.server_at > pg_catalog.clock_timestamp() - interval '10 minutes';

    if v_recent >= 12 then
      raise exception using errcode = '54000', message = 'clock_rate_limited';
    end if;
  end if;

  -- After the replay: an answer once given never changes with the setting.
  if p_work_location is not null and not private.module_enabled(p_organization_id, 'telework') then
    raise exception using errcode = '22023', message = 'telework_disabled';
  end if;

  if not exists (
    select 1
    from public.site_assignments as assignment
    join public.sites as site
      on site.organization_id = assignment.organization_id
     and site.id = assignment.site_id
    where assignment.organization_id = p_organization_id
      and assignment.site_id = p_site_id
      and assignment.employee_id = p_employee_id
      and site.active
  ) then
    raise exception using errcode = '42501', message = 'site_not_assigned';
  end if;

  v_last := private.last_effective_event(p_organization_id, p_employee_id);
  v_state := private.clock_state_after(v_last.type);

  if not (
    (p_type = 'clock_in' and v_state = 'off')
    or (p_type in ('clock_out', 'break_start') and v_state = 'working')
    or (p_type = 'break_end' and v_state = 'on_break')
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'invalid_transition',
      detail = pg_catalog.format('state=%s type=%s', v_state, p_type);
  end if;

  -- The append trigger re-stamps both with the post-lock clock_timestamp().
  v_now := pg_catalog.clock_timestamp();

  insert into public.clock_events (
    organization_id,
    site_id,
    employee_id,
    type,
    occurred_at,
    server_at,
    client_captured_at,
    source,
    device_id,
    actor_user_id,
    idempotency_key,
    work_location
  )
  values (
    p_organization_id,
    p_site_id,
    p_employee_id,
    p_type,
    v_now,
    v_now,
    p_client_captured_at,
    p_source,
    p_device_id,
    p_actor_user_id,
    p_idempotency_key,
    p_work_location
  )
  returning * into v_event;

  v_metadata := pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'employee_id', p_employee_id,
    'site_id', p_site_id,
    'type', p_type,
    'source', p_source,
    'work_location', p_work_location
  ));

  if p_source = 'kiosk' then
    perform private.write_kiosk_audit(
      p_organization_id,
      'clock_event.recorded',
      'clock_event',
      v_event.id,
      v_metadata || pg_catalog.jsonb_build_object('device_id', p_device_id)
    );
  else
    perform private.write_audit(p_organization_id, 'clock_event.recorded', 'clock_event', v_event.id, v_metadata);
  end if;

  return v_event;
end;
$$;

-- 2. Correction requests -----------------------------------------------------------------

create or replace function private.request_correction(
  p_kind text,
  p_target_event_ids uuid[],
  p_proposed jsonb,
  p_reason text
)
returns public.correction_requests
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_parsed record;
  v_employee_id uuid;
  v_request public.correction_requests;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  select parsed.*
  into v_parsed
  from private.correction_parse(p_kind, p_target_event_ids, p_proposed, p_reason) as parsed;

  -- The caller acts for themselves only.
  select employee.id
  into v_employee_id
  from public.employees as employee
  join public.memberships as membership
    on membership.organization_id = employee.organization_id
   and membership.user_id = employee.user_id
  where employee.organization_id = v_parsed.o_organization_id
    and employee.user_id = v_user_id
    and employee.active
    and membership.status = 'active';

  if not found or (p_kind <> 'add' and v_employee_id <> v_parsed.o_target_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  perform private.correction_check(
    v_parsed.o_organization_id, v_employee_id, p_kind, v_parsed.o_targets, v_parsed.o_site_ids,
    v_parsed.o_events, v_now
  );

  -- Employee lock first (lock order 1003 -> 1001), so the counts below cannot
  -- be raced by parallel requests.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(v_employee_id::text));

  if (
    select pg_catalog.count(*)
    from public.correction_requests as pending
    where pending.organization_id = v_parsed.o_organization_id
      and pending.employee_id = v_employee_id
      and pending.status = 'pending'
  ) >= 20 then
    raise exception using errcode = 'P0001', message = 'too_many_pending';
  end if;

  -- Every request is a permanent hash-chained audit row, withdrawn or not, so
  -- the number created per hour is capped as well. Requests the offline sync
  -- creates have their own count (a long queue must not block a manual one).
  if (
    select pg_catalog.count(*)
    from public.correction_requests as created
    where created.organization_id = v_parsed.o_organization_id
      and created.employee_id = v_employee_id
      and not created.offline
      and created.created_at > v_now - interval '1 hour'
  ) >= 20 then
    raise exception using errcode = '54000', message = 'correction_rate_limited';
  end if;

  insert into public.correction_requests (
    organization_id, employee_id, requested_by, kind, target_event_ids, proposed, reason
  )
  values (
    v_parsed.o_organization_id,
    v_employee_id,
    v_user_id,
    p_kind,
    v_parsed.o_targets,
    pg_catalog.jsonb_build_object('events', v_parsed.o_events),
    v_parsed.o_reason
  )
  returning * into v_request;

  perform private.write_audit(
    v_parsed.o_organization_id,
    'correction_request.created',
    'correction_request',
    v_request.id,
    pg_catalog.jsonb_build_object(
      'employee_id', v_employee_id,
      'kind', p_kind,
      'target_count', cardinality(v_parsed.o_targets),
      'event_count', jsonb_array_length(v_parsed.o_events)
    )
  );

  return v_request;
end;
$$;

-- 3. Offline sync -------------------------------------------------------------------------

create or replace function private.clock_offline(
  p_type text,
  p_idempotency_key uuid,
  p_site_id uuid,
  p_client_captured_at timestamptz,
  p_work_location text default null
)
returns table (o_outcome text, o_event_id uuid, o_correction_id uuid, o_reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_captured timestamptz := p_client_captured_at;
  v_organization_id uuid;
  v_employee_id uuid;
  v_now timestamptz;
  v_site_active boolean;
  v_assigned boolean;
  v_existing public.clock_events;
  v_request public.correction_requests;
  v_request_id uuid;
  v_last public.clock_events;
  v_later boolean;
  v_cause text;
  v_late boolean;
  v_event public.clock_events;
  v_events jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if p_type is null or p_type not in ('clock_in', 'clock_out', 'break_start', 'break_end') then
    raise exception using errcode = '22023', message = 'invalid_clock_type';
  end if;

  if p_idempotency_key is null
    or p_site_id is null
    or v_captured is null
    or v_captured in ('infinity', '-infinity')
  then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  perform private.check_work_location(p_type, p_work_location);

  -- Same identity rules as rpc_clock: the site decides the organization and
  -- the employee row is always the caller's own.
  select site.organization_id, site.active
  into v_organization_id, v_site_active
  from public.sites as site
  where site.id = p_site_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  select employee.id
  into v_employee_id
  from public.employees as employee
  join public.memberships as membership
    on membership.organization_id = employee.organization_id
   and membership.user_id = employee.user_id
  where employee.organization_id = v_organization_id
    and employee.user_id = v_user_id
    and employee.active
    and membership.status = 'active';

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(v_employee_id::text));
  v_now := pg_catalog.clock_timestamp();

  -- Replays first (under the employee lock), so a switched-off setting or a
  -- later event never changes an answer already given. The key may also be
  -- a live rpc_clock whose response was lost before the client queued it.
  select event.*
  into v_existing
  from public.clock_events as event
  where event.organization_id = v_organization_id
    and event.employee_id = v_employee_id
    and event.idempotency_key = p_idempotency_key;

  if found then
    if v_existing.type <> p_type or v_existing.site_id <> p_site_id then
      raise exception using errcode = '22023', message = 'idempotency_key_reused';
    end if;

    -- A late event recorded at sync time: return its adjust request too
    -- (whatever its status now), or none if the request was not created.
    if v_existing.offline and v_existing.occurred_at is distinct from v_existing.client_captured_at then
      select request.id
      into v_request_id
      from public.correction_requests as request
      where request.organization_id = v_organization_id
        and request.employee_id = v_employee_id
        and request.idempotency_key = p_idempotency_key
        and request.kind = 'adjust'
        and request.target_event_ids = array[v_existing.id];

      return query select 'recorded'::text, v_existing.id, v_request_id, 'offline_skew'::text;
      return;
    end if;

    return query select 'recorded'::text, v_existing.id, null::uuid, null::text;
    return;
  end if;

  select request.*
  into v_request
  from public.correction_requests as request
  where request.organization_id = v_organization_id
    and request.employee_id = v_employee_id
    and request.idempotency_key = p_idempotency_key;

  if found then
    if v_request.kind = 'adjust' then
      -- The adjust shape ({target_event_id, occurred_at}) has no type or
      -- site: compare with its target. Normally answered above, since the
      -- target carries the same key and events are never deleted.
      select event.*
      into v_existing
      from public.clock_events as event
      where event.organization_id = v_organization_id
        and event.employee_id = v_employee_id
        and event.id = v_request.target_event_ids[1];

      if not found or v_existing.type <> p_type or v_existing.site_id <> p_site_id then
        raise exception using errcode = '22023', message = 'idempotency_key_reused';
      end if;
      return query select 'recorded'::text, v_existing.id, v_request.id, v_request.offline_reason;
      return;
    end if;

    if (v_request.proposed #>> '{events,0,type}') is distinct from p_type
      or (v_request.proposed #>> '{events,0,site_id}') is distinct from p_site_id::text
    then
      raise exception using errcode = '22023', message = 'idempotency_key_reused';
    end if;
    return query select 'correction_requested'::text, null::uuid, v_request.id, v_request.offline_reason;
    return;
  end if;

  if p_work_location is not null and not private.module_enabled(v_organization_id, 'telework') then
    raise exception using errcode = '22023', message = 'telework_disabled';
  end if;

  if not private.offline_clocking_enabled(v_organization_id) then
    return query select 'rejected'::text, null::uuid, null::uuid, 'offline_disabled'::text;
    return;
  end if;

  -- Not plausible as a fact: a device clock ahead of the server, or older
  -- than any correction may reach.
  if v_captured > v_now then
    return query select 'rejected'::text, null::uuid, null::uuid, 'captured_in_future'::text;
    return;
  end if;

  if v_captured < v_now - pg_catalog.make_interval(days => private.correction_max_age_days(v_organization_id)) then
    return query select 'rejected'::text, null::uuid, null::uuid, 'captured_too_old'::text;
    return;
  end if;

  -- A correction at an inactive site could never be approved.
  if not v_site_active then
    return query select 'rejected'::text, null::uuid, null::uuid, 'site_inactive'::text;
    return;
  end if;

  v_assigned := exists (
    select 1
    from public.site_assignments as assignment
    where assignment.organization_id = v_organization_id
      and assignment.site_id = p_site_id
      and assignment.employee_id = v_employee_id
  );

  v_last := private.last_effective_event(v_organization_id, v_employee_id);

  -- A real later event: by device time for a late offline row (it stands at
  -- its sync time but happened at its captured time), else by occurred_at.
  -- A device time never lies after occurred_at, so the index bound holds.
  v_later := exists (
    select 1
    from public.clock_events as event
    where event.organization_id = v_organization_id
      and event.employee_id = v_employee_id
      and event.type <> 'void'
      and event.occurred_at >= v_captured
      and case
        when event.offline and event.occurred_at is distinct from event.client_captured_at
          then event.client_captured_at
        else event.occurred_at
      end >= v_captured
      and not exists (
        select 1
        from public.clock_events as superseding
        where superseding.supersedes_event_id = event.id
      )
  );

  -- The trigger allows 72 hours before its own server_at, stamped after the
  -- chain lock (1002); five minutes of margin covers that wait. Within that
  -- hard cap, a delay beyond the org's offline_max_skew_minutes is for a
  -- manager to confirm: a phone clock set back is the obvious way to backdate.
  v_cause := case
    when v_captured < v_now - interval '72 hours' + interval '5 minutes' then 'outside_window'
    when v_captured < v_now - pg_catalog.make_interval(mins => private.offline_max_skew_minutes(v_organization_id))
      then 'offline_skew'
    when not v_assigned then 'site_not_assigned'
    when v_later then 'later_event_exists'
    when private.clock_next_state(private.clock_state_after(v_last.type), p_type) is null then 'invalid_transition'
    -- In order by device time, but the last event is a late one stored at its
    -- sync time, after the captured time: only a later time keeps the chain
    -- in order, so this one is late too.
    when v_last.id is not null and v_last.occurred_at >= v_captured then 'offline_skew'
  end;

  -- Late but otherwise valid: the same rules as a recorded offline event,
  -- checked at the captured time. Recording it at the (later) server time
  -- keeps the order of events, since nothing effective happened after the
  -- captured time.
  v_late := coalesce(
    v_cause = 'offline_skew'
      and v_assigned
      and not v_later
      and private.clock_next_state(private.clock_state_after(v_last.type), p_type) is not null,
    false
  );

  if v_cause is null or v_late then
    -- Own cap, apart from live presses: a queue of a few days (three days of
    -- shifts with breaks is well under a hundred events) syncs in one go, a
    -- script replaying captured times does not. Refused with 54000, not
    -- rejected: the entry stays on the device and goes through later.
    if (
      select
        pg_catalog.count(*) filter (where recent.server_at > v_now - interval '1 hour') >= 100
        or pg_catalog.count(*) >= 300
      from public.clock_events as recent
      where recent.organization_id = v_organization_id
        and recent.employee_id = v_employee_id
        and recent.offline
        and recent.server_at > v_now - interval '24 hours'
    ) then
      raise exception using errcode = '54000', message = 'clock_rate_limited';
    end if;

    insert into public.clock_events (
      organization_id,
      site_id,
      employee_id,
      type,
      occurred_at,
      server_at,
      client_captured_at,
      source,
      actor_user_id,
      idempotency_key,
      offline,
      work_location
    )
    values (
      v_organization_id,
      p_site_id,
      v_employee_id,
      p_type,
      -- Late: any time other than the captured one makes the append trigger
      -- stamp occurred_at = server_at.
      case when v_late then v_now else v_captured end,
      v_now,
      v_captured,
      'app',
      v_user_id,
      p_idempotency_key,
      true,
      p_work_location
    )
    returning * into v_event;

    perform private.write_audit(
      v_organization_id,
      'clock_event.recorded',
      'clock_event',
      v_event.id,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'employee_id', v_employee_id,
        'site_id', p_site_id,
        'type', p_type,
        'source', 'app',
        'offline', true,
        'skew_seconds', pg_catalog.floor(extract(epoch from (v_event.server_at - v_event.client_captured_at)))::bigint,
        'offline_reason', case when v_late then 'offline_skew' end,
        'work_location', p_work_location
      ))
    );

    if not v_late then
      return query select 'recorded'::text, v_event.id, null::uuid, null::text;
      return;
    end if;

    -- The captured time goes to a manager as an adjust of this event. It
    -- lies after the device time of every effective event, so it normally
    -- coincides with none; the check stays as a guard. Approval re-checks
    -- the whole sequence, so a queued period is approved oldest first. No request beyond the pending cap: the event
    -- is recorded either way and the employee can still ask for a correction.
    v_events := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'target_event_id', v_event.id,
      'occurred_at', v_captured
    ));

    if private.proposed_times_problem(v_organization_id, v_employee_id, v_events) is not null
      or (
        select pg_catalog.count(*)
        from public.correction_requests as pending
        where pending.organization_id = v_organization_id
          and pending.employee_id = v_employee_id
          and pending.status = 'pending'
      ) >= 20
      or private.offline_requests_last_hour(v_organization_id, v_employee_id, v_now) >= 20
    then
      return query select 'recorded'::text, v_event.id, null::uuid, 'offline_skew'::text;
      return;
    end if;

    insert into public.correction_requests (
      organization_id,
      employee_id,
      requested_by,
      kind,
      target_event_ids,
      proposed,
      reason,
      offline,
      idempotency_key,
      offline_reason
    )
    values (
      v_organization_id,
      v_employee_id,
      v_user_id,
      'adjust',
      array[v_event.id],
      pg_catalog.jsonb_build_object('events', v_events),
      'Offline geregistreerd',
      true,
      p_idempotency_key,
      'offline_skew'
    )
    returning * into v_request;

    perform private.write_audit(
      v_organization_id,
      'correction_request.created',
      'correction_request',
      v_request.id,
      pg_catalog.jsonb_build_object(
        'employee_id', v_employee_id,
        'kind', 'adjust',
        'target_count', 1,
        'event_count', 1,
        'offline', true,
        'offline_reason', 'offline_skew'
      )
    );

    return query select 'recorded'::text, v_event.id, v_request.id, 'offline_skew'::text;
    return;
  end if;

  -- Does not fit: the manager decides. Same stored shape as
  -- rpc_request_correction; approval re-validates everything.
  v_events := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'type', p_type,
    'occurred_at', v_captured,
    'site_id', p_site_id
  ));

  if private.proposed_times_problem(v_organization_id, v_employee_id, v_events) is not null then
    return query select 'rejected'::text, null::uuid, null::uuid, 'time_conflict'::text;
    return;
  end if;

  if (
    select pg_catalog.count(*)
    from public.correction_requests as pending
    where pending.organization_id = v_organization_id
      and pending.employee_id = v_employee_id
      and pending.status = 'pending'
  ) >= 20 then
    return query select 'rejected'::text, null::uuid, null::uuid, 'too_many_pending'::text;
    return;
  end if;

  -- Like the event cap: refused, not rejected, so the entry waits on the device.
  if private.offline_requests_last_hour(v_organization_id, v_employee_id, v_now) >= 20 then
    raise exception using errcode = '54000', message = 'correction_rate_limited';
  end if;

  insert into public.correction_requests (
    organization_id,
    employee_id,
    requested_by,
    kind,
    target_event_ids,
    proposed,
    reason,
    offline,
    idempotency_key,
    offline_reason
  )
  values (
    v_organization_id,
    v_employee_id,
    v_user_id,
    'add',
    '{}',
    pg_catalog.jsonb_build_object('events', v_events),
    'Offline geregistreerd',
    true,
    p_idempotency_key,
    v_cause
  )
  returning * into v_request;

  perform private.write_audit(
    v_organization_id,
    'correction_request.created',
    'correction_request',
    v_request.id,
    pg_catalog.jsonb_build_object(
      'employee_id', v_employee_id,
      'kind', 'add',
      'target_count', 0,
      'event_count', 1,
      'offline', true,
      'offline_reason', v_cause
    )
  );

  return query select 'correction_requested'::text, null::uuid, v_request.id, v_cause;
end;
$$;

-- create or replace keeps the grants; restated so this file stands on its own.
revoke all on function private.offline_requests_last_hour(uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function private.append_live_event(uuid, uuid, uuid, text, uuid, timestamptz, text, uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function private.request_correction(text, uuid[], jsonb, text)
  from public, anon, authenticated, service_role;
revoke all on function private.clock_offline(text, uuid, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;
