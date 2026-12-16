-- P48: a 30-day grace window to correct a leaver's hours (ADR 010, owner decision
-- 2026-12-10).
--
-- Until now a manager could not correct or approve anything for someone who left
-- (employee_inactive): offboarding sets active = false and left_at. Now, for 30 days
-- after left_at, rpc_manager_correct and the approval in rpc_decide_correction work
-- again, ONLY for hours up to left_at:
--
--   * the grace window is open while today (organization time zone) <= left_at + 30
--     (day 30 still works, day 31 is refused: employee_inactive, as before);
--   * every event corrected (targets) and every proposed time must fall on or before
--     left_at in the organization time zone, else event_after_left_at;
--   * never for anonymised people (employee_anonymised, checked first);
--   * someone inactive without left_at (not offboarded) stays refused;
--   * the same hierarchy, self rule, MFA and scope as every manager correction:
--     nothing about who may correct whom changes, and the lock order (1003, employee
--     row FOR SHARE, re-check) is untouched;
--   * clocking is NOT affected: clock functions still refuse inactive people. This
--     window is for corrections only.
--
-- The age window of the organization (correction_max_age_days, default 60 days)
-- still applies on top, so older events stay out of reach.
-- Rejecting a pending request stays possible at any time (it appends nothing).
--
-- Bodies are copied from 20261003100000_manager_corrections.sql, the latest
-- definition of both functions; only the two marked checks changed. Grants stay.

create function private.leaver_grace_open(p_employee public.employees)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_employee.anonymised_at is null
    and not p_employee.active
    and p_employee.left_at is not null
    and private.org_today(p_employee.organization_id) <= p_employee.left_at + 30;
$$;

comment on function private.leaver_grace_open(public.employees) is
  'True for an offboarded, not anonymised person within 30 days after left_at (organization time zone). Corrections only.';

-- Raises event_after_left_at when a leaver is given an instant on a later local day than
-- left_at. Active employees: nothing to check. Inactive without left_at: refused.
create function private.assert_before_left_at(p_employee public.employees, p_instants timestamptz[])
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_timezone text;
begin
  if p_employee.active then
    return;
  end if;

  if p_employee.left_at is null then
    raise exception using errcode = '22023', message = 'employee_inactive';
  end if;

  select organization.timezone
  into v_timezone
  from public.organizations as organization
  where organization.id = p_employee.organization_id;

  if exists (
    select 1
    from pg_catalog.unnest(p_instants) as instant (value)
    where (instant.value at time zone v_timezone)::date > p_employee.left_at
  ) then
    raise exception using errcode = '22023', message = 'event_after_left_at';
  end if;
end;
$$;

comment on function private.assert_before_left_at(public.employees, timestamptz[]) is
  'A leaver may only have hours up to and including left_at (organization time zone) corrected.';

revoke all on function private.leaver_grace_open(public.employees) from public, anon, authenticated, service_role;
revoke all on function private.assert_before_left_at(public.employees, timestamptz[]) from public, anon, authenticated, service_role;

-- rpc_decide_correction: approval of someone who left is allowed within the grace window,
-- for events up to left_at only (see the header). Otherwise as in 20261003100000.
create or replace function private.decide_correction(p_id uuid, p_decision text, p_note text default null)
returns public.correction_requests
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_organization_id uuid;
  v_employee_id uuid;
  v_employee public.employees;
  v_membership public.memberships;
  v_self boolean;
  v_request public.correction_requests;
  v_item record;
  v_target public.clock_events;
  v_event public.clock_events;
  v_added jsonb := '[]'::jsonb;
  v_problem text;
  v_event_count integer := 0;
begin
  select request.organization_id, request.employee_id
  into v_organization_id, v_employee_id
  from public.correction_requests as request
  where request.id = p_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_organization_id);

  if not private.can_see_employee(v_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- Only an owner decides their own request (single-owner businesses); a
  -- manager or admin never does. Recorded as self_decided in the audit row.
  v_self := exists (
    select 1
    from public.employees as employee
    where employee.id = v_employee_id
      and employee.user_id = v_user_id
  );

  if v_self and v_membership.role <> 'owner' then
    raise exception using errcode = '42501', message = 'self_decision_not_allowed';
  end if;

  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '22023', message = 'invalid_decision';
  end if;

  if p_note is not null and (pg_catalog.btrim(p_note) = '' or pg_catalog.char_length(p_note) > 280) then
    raise exception using errcode = '22023', message = 'invalid_note';
  end if;

  -- Lock order: employee (1003) first; the clock chain (1002) and audit chain
  -- (1001) locks follow through the append triggers.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(v_employee_id::text));

  -- Then the employee row, FOR SHARE to commit: offboarding and anonymisation
  -- lock it FOR UPDATE, so neither can commit between these checks and the
  -- appended events. No path takes 1003 after an employees row lock.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = v_employee_id
  for share;

  if not found or v_employee.organization_id <> v_organization_id then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The self rule again, on the locked row (a login may have been linked).
  v_self := v_employee.user_id is not distinct from v_user_id;
  if v_self and v_membership.role <> 'owner' then
    raise exception using errcode = '42501', message = 'self_decision_not_allowed';
  end if;

  -- No events are appended for someone who left or was anonymised. A
  -- rejection appends nothing, so it stays possible.
  if p_decision = 'approved' and v_employee.anonymised_at is not null then
    raise exception using errcode = '22023', message = 'employee_anonymised';
  end if;

  -- Someone who left is correctable for a grace window, see the header.
  if p_decision = 'approved'
    and not v_employee.active
    and not private.leaver_grace_open(v_employee)
  then
    raise exception using errcode = '22023', message = 'employee_inactive';
  end if;

  select request.*
  into v_request
  from public.correction_requests as request
  where request.id = p_id
  for update;

  if v_request.status <> 'pending' then
    raise exception using errcode = '55000', message = 'correction_not_pending';
  end if;

  if p_decision = 'approved' then
    -- A leaver: nothing at or after the day after left_at, neither the events
    -- corrected nor the ones proposed (a no-op for active employees).
    perform private.assert_before_left_at(
      v_employee,
      array(
        select event.occurred_at
        from public.clock_events as event
        where event.id = any (v_request.target_event_ids)
        union all
        select (item.value ->> 'occurred_at')::timestamptz
        from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') as item (value)
      )
    );

    -- Targets must still be the employee's effective events.
    if (
      select pg_catalog.count(*)
      from public.clock_events as event
      where event.id = any (v_request.target_event_ids)
        and event.organization_id = v_request.organization_id
        and event.employee_id = v_request.employee_id
        and event.type <> 'void'
        and not exists (
          select 1
          from public.clock_events as superseding
          where superseding.supersedes_event_id = event.id
        )
    ) <> cardinality(v_request.target_event_ids) then
      raise exception using errcode = '55000', message = 'target_not_effective';
    end if;

    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') as item (value)
      where (item.value ->> 'occurred_at')::timestamptz > pg_catalog.clock_timestamp()
    ) then
      raise exception using errcode = '22023', message = 'proposed_time_in_future';
    end if;

    if v_request.kind = 'add' and exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') as item (value)
      join public.sites as site
        on site.id = (item.value ->> 'site_id')::uuid
      where not site.active
    ) then
      raise exception using errcode = '55000', message = 'site_inactive';
    end if;

    -- Events appended since the request may now share an instant.
    v_problem := private.proposed_times_problem(
      v_request.organization_id, v_request.employee_id, v_request.proposed -> 'events'
    );
    if v_problem is not null then
      raise exception using errcode = '22023', message = v_problem;
    end if;

    if v_request.kind = 'add' then
      v_added := v_request.proposed -> 'events';
    elsif v_request.kind = 'adjust' then
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'type', event.type,
        'occurred_at', item.value -> 'occurred_at'
      ) order by item.ordinal), '[]'::jsonb)
      into v_added
      from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') with ordinality as item (value, ordinal)
      join public.clock_events as event
        on event.id = (item.value ->> 'target_event_id')::uuid;
    end if;

    v_problem := private.correction_sequence_problem(
      v_request.organization_id, v_request.employee_id, v_request.target_event_ids, v_added
    );
    if v_problem is not null then
      raise exception using errcode = 'P0001', message = 'invalid_sequence', detail = v_problem;
    end if;

    -- Append. One row per event: add -> new event, adjust -> superseding
    -- event of the same type and site, remove -> void at the original time.
    for v_item in
      select
        case v_request.kind when 'add' then item.value ->> 'type' else null end as type,
        case v_request.kind when 'add' then (item.value ->> 'site_id')::uuid else null end as site_id,
        (item.value ->> 'occurred_at')::timestamptz as occurred_at,
        (item.value ->> 'target_event_id')::uuid as target_event_id
      from pg_catalog.jsonb_array_elements(
        case v_request.kind
          when 'remove' then (
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('target_event_id', target.id) order by target.ordinal)
            from pg_catalog.unnest(v_request.target_event_ids) with ordinality as target (id, ordinal)
          )
          else v_request.proposed -> 'events'
        end
      ) with ordinality as item (value, ordinal)
      order by item.ordinal
    loop
      if v_item.target_event_id is not null then
        select event.*
        into v_target
        from public.clock_events as event
        where event.id = v_item.target_event_id;
      end if;

      insert into public.clock_events (
        organization_id,
        site_id,
        employee_id,
        type,
        occurred_at,
        server_at,
        source,
        supersedes_event_id,
        correction_id,
        actor_user_id,
        idempotency_key
      )
      values (
        v_request.organization_id,
        case v_request.kind when 'add' then v_item.site_id else v_target.site_id end,
        v_request.employee_id,
        case v_request.kind when 'add' then v_item.type when 'adjust' then v_target.type else 'void' end,
        case v_request.kind when 'remove' then v_target.occurred_at else v_item.occurred_at end,
        pg_catalog.clock_timestamp(),
        'correction',
        case v_request.kind when 'add' then null else v_target.id end,
        v_request.id,
        v_user_id,
        gen_random_uuid()
      )
      returning * into v_event;

      perform private.write_audit(
        v_request.organization_id,
        'clock_event.recorded',
        'clock_event',
        v_event.id,
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'employee_id', v_event.employee_id,
          'site_id', v_event.site_id,
          'type', v_event.type,
          'source', 'correction',
          'correction_id', v_request.id,
          'supersedes_event_id', v_event.supersedes_event_id
        ))
      );

      v_event_count := v_event_count + 1;
    end loop;
  end if;

  update public.correction_requests as request
  set status = p_decision,
      decided_by = v_user_id,
      decided_at = pg_catalog.clock_timestamp(),
      decision_note = p_note
  where request.id = p_id
  returning * into v_request;

  perform private.write_audit(
    v_request.organization_id,
    'correction_request.' || p_decision,
    'correction_request',
    v_request.id,
    pg_catalog.jsonb_build_object(
      'employee_id', v_request.employee_id,
      'kind', v_request.kind,
      'event_count', v_event_count,
      'self_decided', v_self,
      'origin', v_request.origin
    )
  );

  return v_request;
end;
$$;

-- rpc_manager_correct: as in 20261003100000, with the grace window and the left_at check.
create or replace function private.manager_correct(
  p_employee_id uuid,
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
  v_employee public.employees;
  v_membership public.memberships;
  v_target_role text;
  v_parsed record;
  v_request public.correction_requests;
begin
  if v_user_id is null or p_employee_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The organization comes from the employee row, never from input. Unknown
  -- employees look like foreign ones.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_employee.organization_id);

  if not private.can_see_employee(v_employee.id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- Lock order: employee (1003) first; the clock chain (1002) and audit chain
  -- (1001) locks follow through the append triggers. Then the employee row
  -- itself (FOR SHARE, held to commit): offboarding and anonymisation lock it
  -- FOR UPDATE, so neither can slip in between the checks below and the
  -- appended events. No path takes 1003 after an employees row lock.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(v_employee.id::text));

  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for share;

  if not found or v_employee.organization_id <> v_membership.organization_id then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The self rule of decide_correction: a manager or admin never corrects
  -- their own record; an owner may (single-owner businesses), and the approval
  -- audit row then carries self_decided.
  if v_employee.user_id is not distinct from v_user_id and v_membership.role <> 'owner' then
    raise exception using errcode = '42501', message = 'self_correction_not_allowed';
  end if;

  -- The role rule of rpc_kiosk_set_pin: a manager corrects employees (or
  -- people without a login) only; nobody but an owner corrects an owner. No
  -- role oracle: every refusal is not_authorized.
  if v_employee.user_id is not null then
    select member.role
    into v_target_role
    from public.memberships as member
    where member.organization_id = v_employee.organization_id
      and member.user_id = v_employee.user_id;
  end if;

  if (v_membership.role = 'manager' and coalesce(v_target_role, 'employee') <> 'employee')
    or (v_target_role = 'owner' and v_membership.role <> 'owner')
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if v_employee.anonymised_at is not null then
    raise exception using errcode = '22023', message = 'employee_anonymised';
  end if;

  -- Someone who left is correctable for a grace window, see the header.
  if not v_employee.active and not private.leaver_grace_open(v_employee) then
    raise exception using errcode = '22023', message = 'employee_inactive';
  end if;

  -- About 60 manager corrections per actor per hour, over all organizations
  -- (not serialised: concurrent calls by one actor may pass a few more).
  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.correction_requests as recent
      where recent.origin = 'manager'
        and recent.requested_by = v_user_id
        and recent.created_at > v_now - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'correction_rate_limited';
  end if;

  select parsed.*
  into v_parsed
  from private.correction_parse(p_kind, p_target_event_ids, p_proposed, p_reason) as parsed;

  -- Targets and sites must belong to this employee's organization, and the
  -- targets to this employee.
  if v_parsed.o_organization_id <> v_employee.organization_id
    or (p_kind <> 'add' and v_parsed.o_target_employee_id <> v_employee.id)
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- A leaver: nothing after left_at, neither the events corrected nor the
  -- ones proposed (a no-op for active employees).
  perform private.assert_before_left_at(
    v_employee,
    array(
      select event.occurred_at
      from public.clock_events as event
      where event.id = any (v_parsed.o_targets)
      union all
      select (item.value ->> 'occurred_at')::timestamptz
      from pg_catalog.jsonb_array_elements(v_parsed.o_events) as item (value)
    )
  );

  perform private.correction_check(
    v_employee.organization_id, v_employee.id, p_kind, v_parsed.o_targets, v_parsed.o_site_ids,
    v_parsed.o_events, v_now
  );

  -- No pending cap: this row is decided before the transaction ends, so it
  -- never counts as pending and the employee's own open requests do not block
  -- the manager.
  insert into public.correction_requests (
    organization_id, employee_id, requested_by, kind, target_event_ids, proposed, reason, origin
  )
  values (
    v_employee.organization_id,
    v_employee.id,
    v_user_id,
    p_kind,
    v_parsed.o_targets,
    pg_catalog.jsonb_build_object('events', v_parsed.o_events),
    v_parsed.o_reason,
    'manager'
  )
  returning * into v_request;

  perform private.write_audit(
    v_employee.organization_id,
    'correction_request.created',
    'correction_request',
    v_request.id,
    pg_catalog.jsonb_build_object(
      'employee_id', v_employee.id,
      'kind', p_kind,
      'target_count', cardinality(v_parsed.o_targets),
      'event_count', jsonb_array_length(v_parsed.o_events),
      'origin', 'manager'
    )
  );

  -- The normal approval, in this transaction: it checks the caller again,
  -- re-validates, appends the events and writes their audit rows. If it
  -- raises, the request row above is rolled back with everything else.
  v_request := private.decide_correction(v_request.id, 'approved', null);

  -- Defence in depth: never return (or leave) anything but an approved row.
  if v_request.status is distinct from 'approved' then
    raise exception using errcode = 'P0001', message = 'correction_not_applied';
  end if;

  return v_request;
end;
$$;
