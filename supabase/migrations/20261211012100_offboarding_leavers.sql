-- P21: offboarding and leavers (ADR 016).
--
-- 1. offboard_employee refuses while the person is still working or on a break
--    (open_shift), so no shift is left that nobody can close.
-- 2. Sessions belong to the login, not to one organization: offboarding ends them
--    only when the login has no other active membership. Suspending the membership
--    already cuts all access here (RLS reads the live membership on every request).
-- 3. sign_out_everywhere (the explicit lost-phone lever) refuses suspended targets
--    (someone who left is no longer ours to sign out). Nothing is written in the
--    login's other organizations: that would tell them about a second employer.
-- 4. my_data_export also covers organizations the caller has left, until
--    anonymisation: the JSON self-export is all a leaver keeps there.

-- 1. Internal session revocation (no grants) --------------------------------------------------

create function private.revoke_all_sessions(p_user_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sessions integer;
begin
  delete from auth.refresh_tokens as token
  where token.user_id = p_user_id::text;

  delete from auth.sessions as session
  where session.user_id = p_user_id;
  get diagnostics v_sessions = row_count;

  return v_sessions;
end;
$$;

revoke all on function private.revoke_all_sessions(uuid) from public, anon, authenticated, service_role;

-- 2. Offboarding --------------------------------------------------------------------------------

-- Body from 20260929170000_gdpr_fixes.sql, with the open-shift check and the
-- conditional session revocation added.
create or replace function private.offboard_employee(p_employee_id uuid, p_left_at date default null)
returns date
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_target public.memberships;
  v_last public.clock_events;
  v_today date;
  v_left_at date;
  v_last_event date;
  v_pins integer;
  v_sessions integer := 0;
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

  if v_employee.left_at is not null or v_employee.anonymised_at is not null then
    raise exception using errcode = '55000', message = 'already_left';
  end if;

  -- Reinstating would lift a suspension that offboarding did not set.
  if v_target.id is not null and v_target.status = 'suspended' then
    raise exception using errcode = '55000', message = 'membership_suspended';
  end if;

  v_today := private.org_today(v_employee.organization_id);
  v_left_at := coalesce(p_left_at, v_today);
  if v_left_at > v_today or v_left_at < v_today - 366 then
    raise exception using errcode = '22023', message = 'invalid_left_at';
  end if;

  -- The retention clock may never start before the person's own last fact.
  select (pg_catalog.max(event.occurred_at) at time zone organization.timezone)::date
  into v_last_event
  from public.clock_events as event
  join public.organizations as organization on organization.id = event.organization_id
  where event.organization_id = v_employee.organization_id
    and event.employee_id = v_employee.id
  group by organization.timezone;

  if v_left_at < v_last_event then
    raise exception using errcode = '22023', message = 'left_at_before_last_event';
  end if;

  -- After leaving, nobody can close a shift any more (corrections refuse inactive
  -- people), so it must be closed first. One state per person across all sites.
  v_last := private.last_effective_event(v_employee.organization_id, v_employee.id);
  if v_last.id is not null and private.clock_state_after(v_last.type) <> 'off' then
    raise exception using errcode = '55000', message = 'open_shift';
  end if;

  update public.employees as employee
  set left_at = v_left_at,
      active = false
  where employee.id = v_employee.id;

  if v_target.id is not null then
    update public.memberships as member
    set status = 'suspended'
    where member.id = v_target.id;
  end if;

  -- A kiosk PIN outlives nothing: reinstating needs a new one.
  delete from public.employee_pins as pin
  where pin.organization_id = v_employee.organization_id
    and pin.employee_id = v_employee.id;
  get diagnostics v_pins = row_count;

  -- Sessions belong to the login. The suspension above already ends all access
  -- here; only a login that has nowhere else to work is signed out.
  if v_employee.user_id is not null
    and not exists (
      select 1
      from public.memberships as other
      where other.user_id = v_employee.user_id
        and other.status = 'active'
    )
  then
    v_sessions := private.revoke_all_sessions(v_employee.user_id);
  end if;

  perform private.write_audit(
    v_employee.organization_id,
    'employee.offboarded',
    'employee',
    v_employee.id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'left_at', v_left_at,
      'membership_id', v_target.id,
      'previous_status', v_target.status,
      'pin_deleted', v_pins > 0,
      'sessions_revoked', v_sessions
    ))
  );

  return v_left_at;
end;
$$;

-- 3. Sign out everywhere ------------------------------------------------------------------------

-- Body from 20261203120000_onboarding_gaps.sql. Changes: suspended targets are
-- refused and the revocation lives in private.revoke_all_sessions.
create or replace function private.sign_out_everywhere(p_employee_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_caller public.memberships;
  v_organization_id uuid;
  v_user_id uuid;
  v_target_role text;
  v_target_status text;
  v_sessions integer;
begin
  select employee.organization_id, employee.user_id
  into v_organization_id, v_user_id
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_caller := private.require_privileged(v_organization_id);

  if not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if v_user_id is null then
    raise exception using errcode = '22023', message = 'employee_has_no_login';
  end if;

  select member.role, member.status
  into v_target_role, v_target_status
  from public.memberships as member
  where member.organization_id = v_organization_id
    and member.user_id = v_user_id;

  -- Sessions belong to the login, not to one organization. Someone who was only
  -- invited here (and may be a member elsewhere) has not accepted, and someone who
  -- left (suspended) is no longer ours: neither is for this organization to sign out.
  if v_target_status is null or v_target_status <> 'active' then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if (v_caller.role = 'manager' and v_target_role <> 'employee')
    or (v_target_role = 'owner' and v_caller.role <> 'owner')
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_sessions := private.revoke_all_sessions(v_user_id);

  perform private.write_audit(
    v_organization_id,
    'member.signed_out_everywhere',
    'employee',
    p_employee_id,
    pg_catalog.jsonb_build_object('user_id', v_user_id, 'sessions_revoked', v_sessions)
  );

  return v_sessions;
end;
$$;

-- 4. Self-export of people who left -------------------------------------------------------------

-- The caller's own data: every organization where they are an active member, and
-- those they left (suspended with a last day) until anonymisation. Never someone
-- merely suspended, never an anonymised record.
create or replace function private.my_data_export()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_row record;
  v_documents jsonb := '[]'::jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  for v_row in
    select employee.id, employee.organization_id
    from public.employees as employee
    join public.memberships as member
      on member.organization_id = employee.organization_id
     and member.user_id = employee.user_id
    where employee.user_id = v_user_id
      and (
        member.status = 'active'
        or (
          member.status = 'suspended'
          and employee.left_at is not null
          and employee.anonymised_at is null
        )
      )
    order by employee.organization_id
  loop
    perform private.write_audit(
      v_row.organization_id,
      'employee.self_data_exported',
      'employee',
      v_row.id,
      '{}'::jsonb
    );
    v_documents := v_documents || pg_catalog.jsonb_build_array(private.subject_document(v_row.id));
  end loop;

  if pg_catalog.jsonb_array_length(v_documents) = 0 then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  return pg_catalog.jsonb_build_object(
    'format', 'cloxa.my_data_export.v1',
    'generated_at', pg_catalog.clock_timestamp(),
    'user_id', v_user_id,
    'organizations', v_documents
  );
end;
$$;

comment on function public.rpc_my_data_export() is
  'Self: everything about the caller in each organization where they are an active member, and where they left until anonymisation. Audited per org.';

-- 5. Is there anything for a leaver to download? ---------------------------------------------------

-- /geen-toegang and the settings page show the download link only when it will work.
-- RLS hides a left person's own employee row (their membership is suspended), so a
-- definer function answers it, for the caller only, as a plain boolean.
create function private.has_leaver_records()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employees as employee
    join public.memberships as member
      on member.organization_id = employee.organization_id
     and member.user_id = employee.user_id
    where employee.user_id = (select auth.uid())
      and member.status = 'suspended'
      and employee.left_at is not null
      and employee.anonymised_at is null
  );
$$;

create function public.rpc_has_leaver_records()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_leaver_records();
$$;

comment on function public.rpc_has_leaver_records() is
  'Self: whether the caller has left an organization whose records they can still download (my_data_export).';

revoke all on function private.has_leaver_records() from public, anon, authenticated, service_role;
revoke all on function public.rpc_has_leaver_records() from public, anon, authenticated, service_role;
grant execute on function public.rpc_has_leaver_records() to authenticated;

-- 6. No clock event after offboarding (race) ---------------------------------------------------

-- Bodies from 20261211002600_clock_rate_limit.sql (all checks and the P26 rate limits
-- unchanged). The only addition is the employee-row re-check after the 1003 lock.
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

  -- Offboarding locks the employee row FOR UPDATE and checks for an open shift: a press
  -- that passed the caller's active check before that must not append an event after
  -- it. FOR SHARE (held to commit) makes the two exclusive, and the press sees the
  -- committed result. 1003 is taken before the row, as in manager_correct; offboarding
  -- never takes 1003 after its row lock.
  perform 1
  from public.employees as employee
  where employee.id = p_employee_id
    and employee.organization_id = p_organization_id
    and employee.active
    and employee.anonymised_at is null
  for share;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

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

  -- Same as append_live_event: no event may follow an offboarding that checked for open
  -- shifts under the row lock.
  perform 1
  from public.employees as employee
  where employee.id = v_employee_id
    and employee.organization_id = v_organization_id
    and employee.active
    and employee.anonymised_at is null
  for share;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;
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
