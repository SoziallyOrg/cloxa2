-- P21: offboarding and leavers (ADR 016).
--
-- 1. offboard_employee refuses while the person is still working or on a break
--    (open_shift), so no shift is left that nobody can close.
-- 2. Sessions belong to the login, not to one organization: offboarding ends them
--    only when the login has no other active membership. Suspending the membership
--    already cuts all access here (RLS reads the live membership on every request).
-- 3. sign_out_everywhere (the explicit lost-phone lever) refuses suspended targets
--    (someone who left is no longer ours to sign out) and leaves an actor-neutral
--    trace in the other organizations whose sessions it ended.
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
-- refused, the revocation lives in private.revoke_all_sessions, and the other
-- organizations of the login get an actor-neutral audit row (no name of who did it,
-- nor of which organization).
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
  v_other record;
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

  -- The sessions were shared with the employers where the login is active: say so
  -- there, without naming who did it or from where (the actor stays empty).
  for v_other in
    select employee.organization_id, employee.id
    from public.memberships as member
    join public.employees as employee
      on employee.organization_id = member.organization_id
     and employee.user_id = member.user_id
    where member.user_id = v_user_id
      and member.status = 'active'
      and member.organization_id <> v_organization_id
    order by member.organization_id
  loop
    perform private.write_kiosk_audit(
      v_other.organization_id,
      'member.sessions_ended_elsewhere',
      'employee',
      v_other.id,
      '{}'::jsonb
    );
  end loop;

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
