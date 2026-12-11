-- Kiosk admin (P27): lift a pause, forgive typos after a correct PIN, inactive-site state.
--
-- * private.kiosk_unpause / public.rpc_kiosk_unpause: owner/admin with fresh
--   MFA (same rule as every kiosk admin action) lifts a device pause. It clears
--   paused_until and the device's recent pin_failure rows, so one more typo does
--   not pause the tablet again at once. Audited as 'kiosk.device_unpaused'.
--   Lock order as kiosk_verify_pin: 1007 (device) -> device row -> audit chain
--   (1001, inside write_audit). A device that is not paused is refused with
--   'not_paused' (no audit row, no clearing of lockouts).
-- * kiosk_verify_pin: a correct PIN deletes that (device, employee) pin_failure
--   rows, so typos on different visits no longer add up to a lockout.
--   (Body copied from 20260929120000_kiosk_fixes.sql, every check kept.)
-- * kiosk_roster: raises P0001 'site_inactive' for a deactivated site, instead
--   of an empty roster. (Body copied from 20260929110000_kiosk.sql.)
-- * kiosk_new_pairing_code: refuses an inactive site, like kiosk_create.
--   (Body copied from 20260929120000_kiosk_fixes.sql.)

-- Lift a pause --------------------------------------------------------------------------------

create function private.kiosk_unpause(p_device_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_device public.kiosk_devices;
  v_cleared integer;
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

  -- Same order as kiosk_verify_pin: the per-device PIN lock, then the device row.
  perform pg_catalog.pg_advisory_xact_lock(1007, pg_catalog.hashtext(p_device_id::text));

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

  -- Nothing to lift: no audit row, and the failures keep counting.
  if v_device.paused_until is null or v_device.paused_until <= pg_catalog.clock_timestamp() then
    raise exception using errcode = '22023', message = 'not_paused';
  end if;

  update public.kiosk_devices as device
  set paused_until = null
  where device.id = v_device.id;

  -- Without this the next typo would count 30 again and re-pause the tablet.
  delete from private.kiosk_attempts as attempt
  where attempt.kind = 'pin_failure'
    and attempt.device_id = v_device.id
    and attempt.created_at > pg_catalog.clock_timestamp() - interval '15 minutes';
  get diagnostics v_cleared = row_count;

  perform private.write_audit(
    v_device.organization_id,
    'kiosk.device_unpaused',
    'kiosk_device',
    v_device.id,
    pg_catalog.jsonb_build_object('site_id', v_device.site_id, 'cleared_failures', v_cleared)
  );
end;
$$;

create function public.rpc_kiosk_unpause(p_device_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.kiosk_unpause(p_device_id);
$$;

comment on function public.rpc_kiosk_unpause(uuid) is
  'Owner/admin with fresh MFA: lift the pause of a kiosk and clear its recent wrong-PIN count. Audited.';

-- A correct PIN forgives earlier typos ------------------------------------------------------------

create or replace function private.kiosk_verify_pin(
  p_device_secret text,
  p_employee_id uuid,
  p_pin text,
  out o_error text,
  out o_tries_left integer,
  out o_retry_after integer,
  out o_organization_id uuid,
  out o_site_id uuid,
  out o_device_id uuid
)
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_device public.kiosk_devices;
  v_now timestamptz;
  v_failures integer;
  v_last_failure timestamptz;
  v_device_failures integer;
  v_known boolean;
  v_eligible boolean;
  v_pin_hash text;
  v_reason text;
  v_metadata jsonb;
begin
  v_device := private.kiosk_device_for(p_device_secret);
  if v_device.id is null or p_employee_id is null then
    o_error := case when v_device.id is null then 'device_unknown' else 'invalid_input' end;
    return;
  end if;

  -- One PIN check at a time per device, so parallel guesses cannot all slip
  -- under a limit. Then the device row, before anything else is locked (see
  -- the header for the order); re-read, since a concurrent call may have
  -- paused or revoked the device meanwhile.
  perform pg_catalog.pg_advisory_xact_lock(1007, pg_catalog.hashtext(v_device.id::text));
  v_now := pg_catalog.clock_timestamp();

  select device.*
  into v_device
  from public.kiosk_devices as device
  where device.id = v_device.id
    and device.status = 'active'
  for update;

  if not found then
    o_error := 'device_unknown';
    return;
  end if;

  o_organization_id := v_device.organization_id;
  o_site_id := v_device.site_id;
  o_device_id := v_device.id;

  -- The pause itself was audited once; calls during it are not.
  if v_device.paused_until > v_now then
    o_error := 'device_paused';
    o_retry_after := greatest(1, ceil(extract(epoch from (v_device.paused_until - v_now))))::integer;
    return;
  end if;

  perform private.kiosk_purge_attempts(v_now);

  select pg_catalog.count(*), pg_catalog.max(attempt.created_at)
  into v_failures, v_last_failure
  from private.kiosk_attempts as attempt
  where attempt.kind = 'pin_failure'
    and attempt.device_id = v_device.id
    and attempt.employee_id = p_employee_id
    and attempt.created_at > v_now - interval '15 minutes';

  -- Blocked calls are neither recorded nor audited, so the fifth failure
  -- starts the block and a locked-out caller cannot flood the audit trail.
  if v_failures >= 5 then
    o_error := 'pin_locked';
    o_retry_after := greatest(1, ceil(extract(epoch from (v_last_failure + interval '15 minutes' - v_now))))::integer;
    return;
  end if;

  -- Only ids of this organization's employees go into its audit trail.
  v_known := exists (
    select 1
    from public.employees as employee
    where employee.id = p_employee_id
      and employee.organization_id = v_device.organization_id
  );
  v_metadata := pg_catalog.jsonb_build_object('device_id', v_device.id)
    || case when v_known then pg_catalog.jsonb_build_object('employee_id', p_employee_id) else '{}'::jsonb end;

  select pin.pin_hash
  into v_pin_hash
  from public.employees as employee
  join public.site_assignments as assignment
    on assignment.organization_id = employee.organization_id
   and assignment.employee_id = employee.id
   and assignment.site_id = v_device.site_id
  join public.sites as site
    on site.organization_id = assignment.organization_id
   and site.id = assignment.site_id
  left join public.employee_pins as pin
    on pin.employee_id = employee.id
  where employee.id = p_employee_id
    and employee.organization_id = v_device.organization_id
    and employee.active
    and site.active
    and not exists (
      select 1
      from public.memberships as membership
      where membership.organization_id = employee.organization_id
        and membership.user_id = employee.user_id
        and membership.status = 'suspended'
    );
  v_eligible := found;

  if v_pin_hash is not null and p_pin ~ '^[0-9]{4,6}$' then
    if extensions.crypt(p_pin, v_pin_hash) = v_pin_hash then
      -- Typos of earlier visits are forgiven. Only this person's rows on this
      -- device: other people's failures keep counting towards the device pause.
      delete from private.kiosk_attempts as attempt
      where attempt.kind = 'pin_failure'
        and attempt.device_id = v_device.id
        and attempt.employee_id = p_employee_id;
      return;
    end if;
    v_reason := 'wrong_pin';
  else
    perform extensions.crypt(coalesce(p_pin, ''), extensions.gen_salt('bf', 10));
    v_reason := case
      when not v_eligible then 'not_eligible'
      when v_pin_hash is null then 'no_pin'
      else 'bad_format'
    end;
  end if;

  insert into private.kiosk_attempts (kind, device_id, employee_id)
  values ('pin_failure', v_device.id, p_employee_id);
  v_failures := v_failures + 1;

  select pg_catalog.count(*)
  into v_device_failures
  from private.kiosk_attempts as attempt
  where attempt.kind = 'pin_failure'
    and attempt.device_id = v_device.id
    and attempt.created_at > v_now - interval '15 minutes';

  -- The row is already locked; the audit chain lock (1001) comes last.
  if v_device_failures >= 30 then
    update public.kiosk_devices as device
    set paused_until = v_now + interval '15 minutes'
    where device.id = v_device.id;
  end if;

  perform private.write_kiosk_audit(
    v_device.organization_id, 'kiosk.pin_failed', 'kiosk_device', v_device.id,
    v_metadata || pg_catalog.jsonb_build_object('reason', v_reason)
  );

  if v_device_failures >= 30 then
    perform private.write_kiosk_audit(
      v_device.organization_id, 'kiosk.device_paused', 'kiosk_device', v_device.id,
      pg_catalog.jsonb_build_object('device_id', v_device.id)
    );
    o_error := 'device_paused';
    o_retry_after := 900;
    return;
  end if;

  if v_failures >= 5 then
    o_error := 'pin_locked';
    o_retry_after := 900;
    return;
  end if;

  o_error := 'pin_invalid';
  o_tries_left := 5 - v_failures;
end;
$$;

-- An inactive site is a state, not an empty list ---------------------------------------------------

create or replace function private.kiosk_roster(p_device_secret text)
returns table (employee_id uuid, display_name text, initials text, has_pin boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_device public.kiosk_devices;
begin
  v_device := private.kiosk_device_for(p_device_secret);

  if v_device.id is null then
    raise exception using errcode = '42501', message = 'device_unknown';
  end if;

  if v_device.paused_until > pg_catalog.clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'device_paused';
  end if;

  if not exists (
    select 1
    from public.sites as site
    where site.organization_id = v_device.organization_id
      and site.id = v_device.site_id
      and site.active
  ) then
    raise exception using errcode = 'P0001', message = 'site_inactive';
  end if;

  -- At most one write a minute, however often the tablet refreshes.
  update public.kiosk_devices as device
  set last_seen_at = pg_catalog.clock_timestamp()
  where device.id = v_device.id
    and (device.last_seen_at is null or device.last_seen_at < pg_catalog.clock_timestamp() - interval '1 minute');

  return query
  select
    employee.id,
    employee.display_name,
    private.name_initials(employee.display_name),
    exists (select 1 from public.employee_pins as pin where pin.employee_id = employee.id)
  from public.employees as employee
  join public.site_assignments as assignment
    on assignment.organization_id = employee.organization_id
   and assignment.employee_id = employee.id
   and assignment.site_id = v_device.site_id
  join public.sites as site
    on site.organization_id = assignment.organization_id
   and site.id = assignment.site_id
  where employee.organization_id = v_device.organization_id
    and employee.active
    and site.active
    and not exists (
      select 1
      from public.memberships as membership
      where membership.organization_id = employee.organization_id
        and membership.user_id = employee.user_id
        and membership.status = 'suspended'
    )
  order by employee.display_name, employee.id;
end;
$$;

-- No new pairing code for a deactivated site ---------------------------------------------------------

create or replace function private.kiosk_new_pairing_code(p_device_id uuid)
returns table (pairing_code text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_device public.kiosk_devices;
  v_code record;
begin
  select device.*
  into v_device
  from public.kiosk_devices as device
  where device.id = p_device_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  perform private.require_kiosk_admin(v_device.organization_id);

  select device.*
  into v_device
  from public.kiosk_devices as device
  where device.id = p_device_id
  for update;

  if v_device.status <> 'active' then
    raise exception using errcode = '22023', message = 'device_revoked';
  end if;

  if not exists (
    select 1
    from public.sites as site
    where site.organization_id = v_device.organization_id
      and site.id = v_device.site_id
      and site.active
  ) then
    raise exception using errcode = '22023', message = 'site_inactive';
  end if;

  select issued.o_code, issued.o_expires_at
  into v_code
  from private.kiosk_issue_code(v_device.organization_id, v_device.id) as issued;

  perform private.write_audit(
    v_device.organization_id,
    'kiosk.pairing_code_created',
    'kiosk_device',
    v_device.id,
    pg_catalog.jsonb_build_object('site_id', v_device.site_id)
  );

  return query select v_code.o_code, v_code.o_expires_at;
end;
$$;

-- Grants -----------------------------------------------------------------------------------------------

revoke all on function private.kiosk_unpause(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_kiosk_unpause(uuid) from public, anon, authenticated, service_role;
grant execute on function public.rpc_kiosk_unpause(uuid) to authenticated;
