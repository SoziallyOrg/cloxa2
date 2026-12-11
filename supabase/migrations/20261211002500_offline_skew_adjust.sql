-- Late offline clock events (ADR 006, amended 2026-12-11).
--
-- Until now an offline event that reached the server more than
-- settings.offline_max_skew_minutes after its captured time became a pending
-- 'add' request and nothing was recorded. A clock-out synced six hours late
-- therefore left the shift open until a manager acted: the employee could not
-- clock in again and the screen kept saying "aan het werk".
--
-- Now, when such a late event is otherwise valid (assigned site, nothing later
-- than the captured time, valid transition), rpc_clock_offline:
--   1. records it at the server time (source 'app', offline = true,
--      client_captured_at = the device time, occurred_at = server_at), so the
--      state moves on and the phone clock never decides a recorded time;
--   2. adds a pending 'adjust' request (offline = true, offline_reason
--      'offline_skew') that proposes the captured time for that event. A
--      manager approving it appends a superseding correction event, as for any
--      adjust request. Nothing chained is rewritten.
-- The queue syncs a whole offline period oldest first. An event that follows
-- such a late event in device time is also recorded at the server time with
-- its own adjust request, even within the skew setting: it can only be
-- stored after the late event, so the chain keeps the captured order and the
-- shift is not left open (a clock-in and clock-out both queued, for example).
-- "Later" is judged by device time for late offline rows and by occurred_at
-- for every other row.
-- Invalid transitions, a later event, an unassigned site and the 72-hour
-- outside_window keep the old 'add' path and reasons. The signature of
-- rpc_clock_offline is unchanged: old clients read 'recorded' + event_id and
-- may ignore the request id. A replay with the same key returns the same event
-- and the same request (also once it is decided).
--
-- Schema changes (constraints only relaxed for exactly this case):
--   - clock_events_offline_check: an offline row keeps occurred_at =
--     client_captured_at, or (late) occurred_at = server_at.
--   - clock_events_append: an offline row whose occurred_at differs from its
--     client_captured_at is stamped at server_at; the captured time must still
--     lie within 72 hours before the sync.
--   - correction_requests_offline_check: an offline request is an 'add' as
--     before, or an 'adjust' of exactly one event with reason 'offline_skew'.
-- Lock order unchanged: 1003 (employee) -> 1002 (clock chain, via the append
-- trigger) -> 1001 (audit chain).

-- 1. clock_events: offline rows recorded at sync time ---------------------------------------

alter table public.clock_events drop constraint clock_events_offline_check;
alter table public.clock_events
  add constraint clock_events_offline_check check (
    not offline
    or (
      source = 'app'
      and client_captured_at is not null
      and (client_captured_at = occurred_at or occurred_at = server_at)
    )
  );

comment on column public.clock_events.offline is
  'Queued on the device while offline (ADR 006): occurred_at = client_captured_at, or, when it synced later than offline_max_skew_minutes, occurred_at = server_at with a pending adjust request to the captured time.';

-- As in modules (20260929180000), plus the late offline branch.
create or replace function private.clock_events_append()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.prev_hash := private.chain_lock_head(new.organization_id, 'clock_events');
  -- Stamped after the chain lock so server_at order matches chain order.
  new.server_at := pg_catalog.clock_timestamp();
  if new.offline then
    if new.client_captured_at is not null and new.occurred_at is distinct from new.client_captured_at then
      -- Synced too late to keep the device time (rpc_clock_offline, offline_skew):
      -- recorded at the server time. The captured time is kept as
      -- client_captured_at, still bounded like any offline time.
      if new.source <> 'app'
        or new.client_captured_at > new.server_at
        or new.client_captured_at < new.server_at - interval '72 hours'
      then
        raise exception using errcode = '22023', message = 'offline_time_out_of_range';
      end if;
      new.occurred_at := new.server_at;
    -- An offline event keeps its captured time, but only within 72 hours
    -- before the sync. Out of range is refused, never silently moved.
    elsif new.source <> 'app'
      or new.occurred_at is null
      or new.occurred_at > new.server_at
      or new.occurred_at < new.server_at - interval '72 hours'
    then
      raise exception using errcode = '22023', message = 'offline_time_out_of_range';
    end if;
  elsif new.source <> 'correction' then
    new.occurred_at := new.server_at;
  end if;
  -- Moving a clock-in (an adjust correction) keeps where the shift was worked.
  if new.source = 'correction'
    and new.type = 'clock_in'
    and new.supersedes_event_id is not null
    and new.work_location is null
  then
    select replaced.work_location
    into new.work_location
    from public.clock_events as replaced
    where replaced.id = new.supersedes_event_id
      and replaced.organization_id = new.organization_id
      and replaced.type = 'clock_in';
  end if;
  new.hash := private.chain_hash(new.prev_hash, private.clock_event_canonical(new));
  perform private.chain_set_head(new.organization_id, 'clock_events', new.id, new.hash);
  return new;
end;
$$;

-- 2. correction_requests: the offline adjust ----------------------------------------------------

alter table public.correction_requests drop constraint correction_requests_offline_check;
alter table public.correction_requests
  add constraint correction_requests_offline_check check (
    case
      when offline then idempotency_key is not null
        and offline_reason in (
          'outside_window', 'offline_skew', 'later_event_exists', 'invalid_transition', 'site_not_assigned'
        )
        and (
          kind = 'add'
          or (kind = 'adjust' and offline_reason = 'offline_skew' and cardinality(target_event_ids) = 1)
        )
      else idempotency_key is null and offline_reason is null
    end
  );

comment on column public.correction_requests.offline is
  'Created by rpc_clock_offline (ADR 006): an add for a queued event that did not fit, or an adjust of a late event recorded at sync time (offline_skew).';

-- 3. rpc_clock_offline ---------------------------------------------------------------------------

-- Same checks, locks and outcomes as in modules (20260929180000), except:
--   - offline_skew with an otherwise valid event: recorded at server time plus
--     a pending adjust to the captured time (o_outcome 'recorded', both ids,
--     o_reason 'offline_skew'). With 20 pending requests, or if the captured
--     instant is taken, the event is still recorded, without the request.
--   - an event captured after a late event's device time but before its
--     server time takes the same path (o_reason 'offline_skew').
--   - later_event_exists compares with the device time of late offline rows.
--   - replays return that event and request again.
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

comment on function public.rpc_clock_offline(text, uuid, uuid, timestamptz, text) is
  'Sync one queued offline clock action of the caller: recorded (late: at server time, with a pending adjust request in correction_id and reason offline_skew), correction_requested or rejected. Idempotent per key. p_work_location as in rpc_clock.';

-- create or replace keeps the grants; restated so this file stands on its own.
revoke all on function private.clock_offline(text, uuid, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;
