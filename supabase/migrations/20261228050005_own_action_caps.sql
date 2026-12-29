-- Hourly caps on what one person can add to the permanent activity log, and a pairing pause that
-- no longer stops somebody with the right code.
--
-- 1. Every download of one's own data (rpc_my_data_export, rpc_record_self_export) and every own
--    PIN (rpc_set_my_pin) writes a hash-chained row that is never removed, without any limit. Now
--    at most 20 an hour per person, organization and kind, like rpc_request_correction: 54000
--    export_rate_limited / pin_rate_limited. Counted in audit_log through the (organization_id,
--    created_at) index. Not serialised, like the other caps on that table: calls at the same moment
--    may pass a few more. A PIN set by a manager is counted for the manager, not for the person.
-- 2. rpc_kiosk_pair: after 5000 wrong codes in 15 minutes (by anybody, there is no login yet) a
--    VALID code was refused too, so a stranger could keep every customer from pairing a tablet. The
--    pause now only answers wrong codes. That does not help somebody who guesses: a code has 40 bits
--    and lives 10 minutes, and lock 1008 lets one attempt through at a time, which is what makes
--    guessing hopeless, not the pause (20260929120000_kiosk_fixes.sql).
--
-- Bodies: my_data_export from 20261211013600_close_organization.sql,
-- record_self_export from 20260929090000_exports.sql, set_my_pin from 20260929110000_kiosk.sql,
-- kiosk_pair from 20260929120000_kiosk_fixes.sql; only the lines about the above changed. No new locks.
-- create or replace keeps the owner and the privileges (none; the public wrappers call them).

create function private.own_action_capped(p_organization_id uuid, p_employee_id uuid, p_action text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select pg_catalog.count(*) >= 20
  from (
    select 1
    from public.audit_log as recent
    where recent.organization_id = p_organization_id
      and recent.actor_user_id = (select auth.uid())
      and recent.action = p_action
      and recent.entity_id = p_employee_id
      and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
    limit 20
  ) as capped;
$$;

comment on function private.own_action_capped(uuid, uuid, text) is
  'Whether the caller already did this 20 times in the last hour for this employee record. Helper of the self-service RPCs.';

revoke all on function private.own_action_capped(uuid, uuid, text) from public, anon, authenticated, service_role;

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
        or (
          member.status = 'suspended'
          and employee.anonymised_at is null
          and private.organization_closed(employee.organization_id)
        )
      )
    order by employee.organization_id
  loop
    if private.own_action_capped(v_row.organization_id, v_row.id, 'employee.self_data_exported') then
      raise exception using errcode = '54000', message = 'export_rate_limited';
    end if;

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

create or replace function private.record_self_export(
  p_employee_id uuid,
  p_period_from date,
  p_period_to date
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organization_id uuid;
begin
  select employee.organization_id
  into v_organization_id
  from public.employees as employee
  join public.memberships as membership
    on membership.organization_id = employee.organization_id
   and membership.user_id = employee.user_id
  where employee.id = p_employee_id
    and employee.user_id = (select auth.uid())
    and membership.status = 'active';

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if p_period_from is null
    or p_period_to is null
    or p_period_to < p_period_from
    or p_period_to - p_period_from > 61
  then
    raise exception using errcode = '22023', message = 'invalid_period';
  end if;

  if private.own_action_capped(v_organization_id, p_employee_id, 'export.self_downloaded') then
    raise exception using errcode = '54000', message = 'export_rate_limited';
  end if;

  perform private.write_audit(
    v_organization_id,
    'export.self_downloaded',
    'employee',
    p_employee_id,
    pg_catalog.jsonb_build_object(
      'period_from', p_period_from,
      'period_to', p_period_to,
      'format', 'csv'
    )
  );
end;
$$;

create or replace function private.set_my_pin(p_pin text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_problem text;
  v_employee record;
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_problem := private.pin_problem(p_pin);
  if v_problem is not null then
    raise exception using errcode = '22023', message = v_problem;
  end if;

  for v_employee in
    select employee.id, employee.organization_id
    from public.employees as employee
    join public.memberships as membership
      on membership.organization_id = employee.organization_id
     and membership.user_id = employee.user_id
    where employee.user_id = v_user_id
      and employee.active
      and membership.status = 'active'
    order by employee.organization_id
  loop
    if private.own_action_capped(v_employee.organization_id, v_employee.id, 'employee.kiosk_pin_set') then
      raise exception using errcode = '54000', message = 'pin_rate_limited';
    end if;

    perform private.store_pin(v_employee.organization_id, v_employee.id, p_pin);
    perform private.write_audit(
      v_employee.organization_id,
      'employee.kiosk_pin_set',
      'employee',
      v_employee.id,
      pg_catalog.jsonb_build_object('by', 'self')
    );
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  return v_count;
end;
$$;

create or replace function private.kiosk_pair(p_code text)
returns table (ok boolean, error_code text, device_secret text, device_name text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_code text := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_code_hash bytea;
  v_device_id uuid;
  v_device public.kiosk_devices;
  v_failures integer;
  v_secret bytea;
begin
  -- Pairing is rare: one global lock keeps the pause count exact.
  perform pg_catalog.pg_advisory_xact_lock(1008, 0);
  v_now := pg_catalog.clock_timestamp();

  perform private.kiosk_purge_attempts(v_now);

  -- A safety valve, not the brute-force defence (see the header). Reaching it
  -- means someone is hammering the endpoint: operators watch the count. It
  -- stops wrong codes only (below): a valid one still pairs its tablet.
  v_failures := private.kiosk_pairing_failures(v_now);

  if v_code ~ '^[A-HJ-NP-Z2-9]{8}$' then
    v_code_hash := extensions.digest(v_code, 'sha256');

    select code.device_id
    into v_device_id
    from private.kiosk_pairing_codes as code
    where code.code_hash = v_code_hash;

    -- Device row first, then its code (the order revoke and new codes use).
    if v_device_id is not null then
      select device.*
      into v_device
      from public.kiosk_devices as device
      where device.id = v_device_id
        and device.status = 'active'
      for update;

      perform 1
      from private.kiosk_pairing_codes as code
      where code.code_hash = v_code_hash
        and code.device_id = v_device_id
        and code.used_at is null
        and code.expires_at > v_now
      for update;

      if not found then
        v_device := null;
      end if;
    end if;
  end if;

  -- Unknown, used and expired codes look the same. No organization is known,
  -- so there is no audit row (like the auth limiter).
  if v_device.id is null then
    -- During a pause they are not recorded, so the pause ends by itself.
    if v_failures >= 5000 then
      return query select false, 'pairing_paused'::text, null::text, null::text;
      return;
    end if;

    insert into private.kiosk_attempts (kind) values ('pair_failure');
    v_failures := v_failures + 1;
    if v_failures >= 500 and v_failures % 100 = 0 then
      raise log 'kiosk pairing: % failed codes in 15 minutes (pause at 5000)', v_failures;
    end if;
    return query select false, 'code_invalid'::text, null::text, null::text;
    return;
  end if;

  update private.kiosk_pairing_codes as code
  set used_at = v_now
  where code.code_hash = v_code_hash;

  delete from private.kiosk_pairing_codes as other
  where other.device_id = v_device.id
    and other.code_hash <> v_code_hash;

  -- Re-pairing replaces the secret: a tablet paired before stops working.
  v_secret := extensions.gen_random_bytes(32);
  update public.kiosk_devices as device
  set secret_hash = extensions.digest(v_secret, 'sha256'),
      last_seen_at = v_now,
      paused_until = null
  where device.id = v_device.id;

  perform private.write_kiosk_audit(
    v_device.organization_id,
    'kiosk.paired',
    'kiosk_device',
    v_device.id,
    pg_catalog.jsonb_build_object('device_id', v_device.id, 'site_id', v_device.site_id)
  );

  return query select true, null::text, pg_catalog.encode(v_secret, 'hex'), v_device.name;
end;
$$;
