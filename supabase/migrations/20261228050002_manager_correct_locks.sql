-- private.manager_correct took the chain locks in the wrong order: its first audit row took the
-- audit chain (1001), then the approval appended the clock events (1002). Anybody clocking in the
-- same organization holds 1002 and then wants 1001, so the two could wait for each other and
-- PostgreSQL cancelled one of them. The order is 1003 (employee) -> 1002 -> 1001
-- (docs/architecture.md): it now takes 1002 before that audit row. The rows and their order stay
-- the same.
--
-- Checked, already in order: append_live_event (rpc_clock and rpc_kiosk_clock), clock_offline,
-- decide_correction, request_correction, withdraw_correction, update_employee, update_site and
-- invite_existing_employee (1003 before any audit row), and kiosk_verify_pin (writes an audit row
-- only when it refuses, and then nothing is clocked).
--
-- Body: 20261211014800_leaver_grace.sql, one statement added.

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

  -- The clock chain (1002) before the audit row takes the audit chain (1001):
  -- the approval below appends clock events after that row.
  perform pg_catalog.pg_advisory_xact_lock(1002, pg_catalog.hashtext(v_employee.organization_id::text));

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
