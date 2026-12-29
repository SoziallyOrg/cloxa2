begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

-- P45: has_fresh_mfa also needs the JWT's session to exist in auth.sessions. Returns
-- the session id for p_sub (the login's existing fixture session, else a new one with a
-- fixed id); login() puts it in the session_id claim. Same block in every pgTAP file.
create function pg_temp.session_for(p_sub text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select s.id into v_id from auth.sessions as s where s.user_id = p_sub::uuid order by s.created_at, s.id limit 1;
  if v_id is null then
    v_id := md5('p45-session:' || p_sub)::uuid;
    insert into auth.sessions (id, user_id)
    select v_id, u.id from auth.users as u where u.id = p_sub::uuid
    on conflict (id) do nothing;
  end if;
  return v_id::text;
end;
$$;

-- Sign in as p_sub for the rest of the transaction. Without p_mfa_age: aal1
-- (email code only). With p_mfa_age: aal2 with a TOTP verified that long ago.
create function pg_temp.login(p_sub text, p_mfa_age interval default null)
returns void
language plpgsql
as $$
declare
  v_now bigint := extract(epoch from now())::bigint;
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_sub,
    'session_id', pg_temp.session_for(p_sub),
    'role', 'authenticated',
    'aal', case when p_mfa_age is null then 'aal1' else 'aal2' end,
    'amr', case
      when p_mfa_age is null then jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', v_now))
      else jsonb_build_array(
        jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now() - p_mfa_age)::bigint),
        jsonb_build_object('method', 'otp', 'timestamp', v_now))
    end
  )::text, true);
end;
$$;
-- What is planned on each day from p_from to p_to, as "<days from today> <local start>".
create function pg_temp.starts(p_employee uuid, p_from integer, p_to integer)
returns text[]
language sql
as $$
  select coalesce(array_agg(
    (block.day - current_date)::text || ' ' || to_char(block.start_at at time zone 'Europe/Brussels', 'HH24:MI')
    order by block.start_at
  ), '{}'::text[])
  from public.rpc_schedule_for(p_employee, current_date + p_from, current_date + p_to) as block;
$$;

-- The same from the batched read.
create function pg_temp.batch_starts(p_employee uuid, p_from integer, p_to integer)
returns text[]
language sql
as $$
  select coalesce(array_agg(
    (block.day - current_date)::text || ' ' || to_char(block.start_at at time zone 'Europe/Brussels', 'HH24:MI')
    order by block.start_at
  ), '{}'::text[])
  from public.rpc_schedules_for(
    '10000000-0000-4000-8000-00000000400a', array[p_employee], current_date + p_from, current_date + p_to
  ) as block;
$$;

-- Every weekday the same hours, so the test does not depend on today's weekday.
create function pg_temp.weekly(p_start text, p_end text)
returns jsonb
language sql
as $$
  select jsonb_object_agg(d.name, jsonb_build_array(jsonb_build_object('start', p_start, 'end', p_end)))
  from unnest(array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) as d (name);
$$;

create function pg_temp.day_pattern(p_day integer, p_blocks jsonb)
returns jsonb
language sql
as $$
  select pg_temp.weekly('08:00', '16:00') || jsonb_build_object('exceptions', jsonb_build_array(
    jsonb_build_object('date', to_char(current_date + p_day, 'YYYY-MM-DD'), 'blocks', p_blocks)));
$$;

grant execute on function pg_temp.starts(uuid, integer, integer) to authenticated;
grant execute on function pg_temp.batch_starts(uuid, integer, integer) to authenticated;
grant execute on function pg_temp.weekly(text, text) to authenticated;
grant execute on function pg_temp.day_pattern(integer, jsonb) to authenticated;

select plan(32);

-- Fixtures (rolled back). One organization, everybody on site A1: owner u1, manager u2
-- (manages A1), employee u3, admin u4, a second manager u5, kiosk-only e6 and e7.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000400' || n)::uuid, 'day-change-u' || n || '@example.test'
from generate_series(1, 5) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000400a', 'Day Change Org');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000040a1', '10000000-0000-4000-8000-00000000400a', 'Site A1');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-00000000400' || n)::uuid, '10000000-0000-4000-8000-00000000400a',
  ('00000000-0000-4000-8000-00000000400' || n)::uuid,
  (array['owner', 'manager', 'employee', 'admin', 'manager'])[n], 'active'
from generate_series(1, 5) as n;

insert into public.employees (id, organization_id, user_id, display_name, statute)
select ('40000000-0000-4000-8000-00000000400' || n)::uuid, '10000000-0000-4000-8000-00000000400a',
  case when n <= 5 then ('00000000-0000-4000-8000-00000000400' || n)::uuid end,
  'Day change employee ' || n, 'student'
from generate_series(1, 7) as n;

insert into public.site_assignments (organization_id, site_id, employee_id)
select '10000000-0000-4000-8000-00000000400a', '20000000-0000-4000-8000-0000000040a1',
  ('40000000-0000-4000-8000-00000000400' || n)::uuid
from generate_series(1, 7) as n;
insert into public.site_assignments (organization_id, site_id, membership_id) values
  ('10000000-0000-4000-8000-00000000400a', '20000000-0000-4000-8000-0000000040a1', '30000000-0000-4000-8000-000000004002');

insert into public.org_modules (organization_id, module, enabled, updated_by) values
  ('10000000-0000-4000-8000-00000000400a', 'student', true, '00000000-0000-4000-8000-000000004001');

-- Structure ---------------------------------------------------------------------------------

select ok(
  (select bool_and(p.prosecdef and exists (
      select 1 from unnest(p.proconfig) as setting where setting in ('search_path=""', 'search_path=')
    ))
   from pg_proc as p
   where p.oid in (
     'private.set_schedule(uuid, date, jsonb, boolean)'::regprocedure,
     'public.rpc_set_schedule(uuid, date, jsonb, boolean)'::regprocedure,
     'private.schedule_for(uuid, date, date)'::regprocedure,
     'private.schedules_for(uuid, uuid[], date, date)'::regprocedure,
     'private.set_employee_module_data(uuid, text, jsonb)'::regprocedure,
     'private.reinstate_employee(uuid)'::regprocedure
   )),
  'the changed functions stay security definer with an empty search_path'
);
select ok(
  not has_function_privilege('authenticated', 'private.set_schedule(uuid, date, jsonb, boolean)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.rpc_set_schedule(uuid, date, jsonb, boolean)', 'EXECUTE'),
  'only a signed-in caller reaches set_schedule, through the public wrapper'
);

-- A day off, an earlier weekly schedule saved after it, and a real later one --------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004002', '1 minute');

select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004003', current_date - 30, pg_temp.weekly('08:00', '16:00'))$$,
  'a call with three arguments (the previous web release) still sets a weekly schedule'
);
select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004003', current_date + 6, pg_temp.day_pattern(6, '[]'), true)$$,
  'day 6 off'
);
select is(
  pg_temp.starts('40000000-0000-4000-8000-000000004003', 5, 7),
  array['5 08:00', '7 08:00'],
  'the day off is off, the days around it are not'
);
select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004003', current_date + 1, pg_temp.weekly('09:00', '13:00'))$$,
  'a new weekly schedule from day 1, saved after the day off'
);
select is(
  pg_temp.starts('40000000-0000-4000-8000-000000004003', 0, 9),
  array['0 08:00', '1 09:00', '2 09:00', '3 09:00', '4 09:00', '5 09:00', '7 09:00', '8 09:00', '9 09:00'],
  'the new weekly schedule counts on after the day off, which stays off'
);
select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004003', current_date + 10, pg_temp.weekly('10:00', '12:00'))$$,
  'a real later weekly schedule from day 10'
);
select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004003', current_date + 2, pg_temp.weekly('07:00', '11:00'))$$,
  'and again a weekly schedule with an earlier start, from day 2'
);
select is(
  pg_temp.starts('40000000-0000-4000-8000-000000004003', 1, 11),
  array['1 09:00', '2 07:00', '3 07:00', '4 07:00', '5 07:00', '7 07:00', '8 07:00', '9 07:00', '10 10:00', '11 10:00'],
  'the later weekly schedule wins from its own date'
);
select is(
  pg_temp.batch_starts('40000000-0000-4000-8000-000000004003', 0, 11),
  pg_temp.starts('40000000-0000-4000-8000-000000004003', 0, 11),
  'the batched read plans the same days'
);
select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004003', current_date + 6, pg_temp.day_pattern(6, '[{"start": "11:00", "end": "12:00"}]'), true)$$,
  'day 6 gets hours after all'
);
select is(
  pg_temp.starts('40000000-0000-4000-8000-000000004003', 6, 7),
  array['6 11:00', '7 07:00'],
  'the newest change of a day counts, for that day only'
);
select throws_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004003', current_date + 8, pg_temp.day_pattern(9, '[]'), true)$$,
  '22023', 'invalid_schedule_pattern', 'a day change that says nothing about its own day is refused'
);
select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004007', current_date + 3, pg_temp.day_pattern(3, '[{"start": "09:30", "end": "12:00"}]'), true)$$,
  'one planned day for someone without a schedule'
);
select is(
  pg_temp.starts('40000000-0000-4000-8000-000000004007', 0, 9),
  array['3 09:30'],
  'plans that day and nothing else'
);

-- Roles: a manager plans employees, not themselves, a manager, an admin or an owner --------------

select throws_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004002', current_date, '{}')$$,
  '42501', 'not_authorized', 'a manager cannot change their own planned hours'
);
select throws_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004001', current_date, '{}')$$,
  '42501', 'not_authorized', 'nor those of the owner on their site'
);
select throws_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004004', current_date, '{}')$$,
  '42501', 'not_authorized', 'nor those of an admin on their site'
);
select throws_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004005', current_date, '{}')$$,
  '42501', 'not_authorized', 'nor those of another manager'
);
select throws_ok(
  $$select public.rpc_set_employee_module_data('40000000-0000-4000-8000-000000004002', 'student', '{}')$$,
  '42501', 'not_authorized', 'a manager cannot change their own module data'
);
select throws_ok(
  $$select public.rpc_set_employee_module_data('40000000-0000-4000-8000-000000004004', 'student', '{}')$$,
  '42501', 'not_authorized', 'nor that of an admin on their site'
);
select lives_ok(
  $$select public.rpc_set_employee_module_data('40000000-0000-4000-8000-000000004006', 'student', '{}')$$,
  'a manager changes the module data of someone without a login'
);

select pg_temp.login('00000000-0000-4000-8000-000000004004', '1 minute');
select lives_ok(
  $$select public.rpc_set_schedule('40000000-0000-4000-8000-000000004004', current_date, '{}')$$,
  'an admin still sets their own schedule'
);
select lives_ok(
  $$select public.rpc_set_employee_module_data('40000000-0000-4000-8000-000000004001', 'student', '{}')$$,
  'and the module data of the owner'
);
reset role;

-- Leaving and coming back --------------------------------------------------------------------------
-- Days are the organization's (Brussels); left_at is set directly so that a test around
-- midnight does not trip over the last-day checks of offboard_employee.

insert into public.schedules (organization_id, employee_id, version, valid_from, pattern, created_by) values
  ('10000000-0000-4000-8000-00000000400a', '40000000-0000-4000-8000-000000004006', 1, current_date - 60,
   pg_temp.weekly('08:00', '16:00'), '00000000-0000-4000-8000-000000004001');
update public.employees
set left_at = (now() at time zone 'Europe/Brussels')::date - 10, active = false
where id = '40000000-0000-4000-8000-000000004006';

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004001', '1 minute');
select lives_ok(
  $$select public.rpc_reinstate_employee('40000000-0000-4000-8000-000000004006')$$,
  'back in service after ten days'
);
select results_eq(
  $$select day - (now() at time zone 'Europe/Brussels')::date
    from public.rpc_schedule_for('40000000-0000-4000-8000-000000004006',
      (now() at time zone 'Europe/Brussels')::date - 12, (now() at time zone 'Europe/Brussels')::date + 1)
    order by 1$$,
  $$values (-12), (-11), (-10), (0), (1)$$,
  'planned until the last working day and again from the return, nothing for the time away'
);
select results_eq(
  $$select day from public.rpc_schedules_for('10000000-0000-4000-8000-00000000400a',
      array['40000000-0000-4000-8000-000000004006']::uuid[], current_date - 20, current_date + 5) order by 1$$,
  $$select day from public.rpc_schedule_for('40000000-0000-4000-8000-000000004006', current_date - 20, current_date + 5) order by 1$$,
  'the batched read leaves out the same days'
);
reset role;

-- Gone and back on the same day: no time away is added.
update public.employees
set left_at = (now() at time zone 'Europe/Brussels')::date, active = false
where id = '40000000-0000-4000-8000-000000004006';
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004001', '1 minute');
select lives_ok(
  $$select public.rpc_reinstate_employee('40000000-0000-4000-8000-000000004006')$$,
  'a mistake undone on the same day'
);
reset role;
select is(
  (select away_periods from public.employees where id = '40000000-0000-4000-8000-000000004006'),
  datemultirange(daterange(
    (now() at time zone 'Europe/Brussels')::date - 9, (now() at time zone 'Europe/Brussels')::date
  )),
  'only the first absence is kept'
);

-- The person's own data file holds both.
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004001', '1 minute');
select ok(
  (public.rpc_subject_export('40000000-0000-4000-8000-000000004006') #>> '{employee,away_periods}') ~ '^\{\[\d{4}-',
  'the data file says when the person was away'
);
select is(
  (
    select count(*)
    from jsonb_array_elements(public.rpc_subject_export('40000000-0000-4000-8000-000000004006') -> 'schedules') as version
    where jsonb_typeof(version -> 'day_change') is distinct from 'boolean'
  ),
  0::bigint, 'and which schedule versions are for one day only'
);
reset role;

select * from finish();
rollback;
