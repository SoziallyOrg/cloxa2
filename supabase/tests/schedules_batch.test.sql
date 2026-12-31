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

select plan(32);

-- Fixtures (rolled back). Org A (Europe/Brussels): owner u1 (e1), employee u2 (e2:
-- Saturday night block over the DST change plus a day override), employee u3 (e3:
-- a new schedule version in range), employee u4 (e4: the leaver), manager u6 (e6,
-- manages site A1 with e2 and e3; e4 is on A2). Org B: owner u5 (e5).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000550' || n)::uuid, 'batch-u' || n || '@example.test'
from generate_series(1, 6) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000550a', 'Batch Org A'),
  ('10000000-0000-4000-8000-00000000550b', 'Batch Org B');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-00000000550' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000550b' else '10000000-0000-4000-8000-00000000550a' end::uuid,
  ('00000000-0000-4000-8000-00000000550' || n)::uuid,
  (array['owner', 'employee', 'employee', 'employee', 'owner', 'manager'])[n],
  'active'
from generate_series(1, 6) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-00000000550' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000550b' else '10000000-0000-4000-8000-00000000550a' end::uuid,
  ('00000000-0000-4000-8000-00000000550' || n)::uuid,
  'Batch employee ' || n
from generate_series(1, 6) as n;

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000055a1', '10000000-0000-4000-8000-00000000550a', 'Batch A1'),
  ('20000000-0000-4000-8000-0000000055a2', '10000000-0000-4000-8000-00000000550a', 'Batch A2'),
  ('20000000-0000-4000-8000-0000000055b1', '10000000-0000-4000-8000-00000000550b', 'Batch B1');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000550a', '20000000-0000-4000-8000-0000000055a1', '40000000-0000-4000-8000-000000005502', null),
  ('10000000-0000-4000-8000-00000000550a', '20000000-0000-4000-8000-0000000055a1', '40000000-0000-4000-8000-000000005503', null),
  ('10000000-0000-4000-8000-00000000550a', '20000000-0000-4000-8000-0000000055a2', '40000000-0000-4000-8000-000000005504', null),
  ('10000000-0000-4000-8000-00000000550b', '20000000-0000-4000-8000-0000000055b1', '40000000-0000-4000-8000-000000005505', null),
  ('10000000-0000-4000-8000-00000000550a', '20000000-0000-4000-8000-0000000055a1', null, '30000000-0000-4000-8000-000000005506');

-- e2 and e4 share one pattern: weekdays 08:00-16:00, Saturday night 22:00-06:00 (the
-- one of 2027-03-27 spans the switch to summer time) and a Tuesday exception.
insert into public.schedules (organization_id, employee_id, version, valid_from, pattern, created_by)
select '10000000-0000-4000-8000-00000000550a', ('40000000-0000-4000-8000-00000000550' || n)::uuid, 1, '2027-01-01',
  '{"mon": [{"start": "08:00", "end": "16:00"}],
    "tue": [{"start": "08:00", "end": "16:00"}],
    "wed": [{"start": "08:00", "end": "16:00"}],
    "thu": [{"start": "08:00", "end": "16:00"}],
    "fri": [{"start": "08:00", "end": "16:00"}],
    "sat": [{"start": "22:00", "end": "06:00"}],
    "exceptions": [{"date": "2027-03-30", "blocks": [{"start": "10:00", "end": "12:00"}]}]}',
  '00000000-0000-4000-8000-000000005501'
from unnest(array[2, 4]) as n;

-- e3: weekdays 08:00-16:00, from Wednesday 2027-03-31 weekdays 09:00-17:00.
insert into public.schedules (organization_id, employee_id, version, valid_from, pattern, created_by) values
  ('10000000-0000-4000-8000-00000000550a', '40000000-0000-4000-8000-000000005503', 1, '2027-01-01',
   '{"mon": [{"start": "08:00", "end": "16:00"}], "tue": [{"start": "08:00", "end": "16:00"}],
     "wed": [{"start": "08:00", "end": "16:00"}], "thu": [{"start": "08:00", "end": "16:00"}],
     "fri": [{"start": "08:00", "end": "16:00"}]}',
   '00000000-0000-4000-8000-000000005501'),
  ('10000000-0000-4000-8000-00000000550a', '40000000-0000-4000-8000-000000005503', 2, '2027-03-31',
   '{"mon": [{"start": "09:00", "end": "17:00"}], "tue": [{"start": "09:00", "end": "17:00"}],
     "wed": [{"start": "09:00", "end": "17:00"}], "thu": [{"start": "09:00", "end": "17:00"}],
     "fri": [{"start": "09:00", "end": "17:00"}]}',
   '00000000-0000-4000-8000-000000005501'),
  ('10000000-0000-4000-8000-00000000550b', '40000000-0000-4000-8000-000000005505', 1, '2027-01-01',
   '{"mon": [{"start": "08:00", "end": "16:00"}], "tue": [{"start": "08:00", "end": "16:00"}],
     "wed": [{"start": "08:00", "end": "16:00"}], "thu": [{"start": "08:00", "end": "16:00"}],
     "fri": [{"start": "08:00", "end": "16:00"}]}',
   '00000000-0000-4000-8000-000000005505');

-- e4 left on Tuesday 2027-03-30 (what private.offboard_employee writes).
update public.employees set left_at = '2027-03-30', active = false
where id = '40000000-0000-4000-8000-000000005504';

-- Structure and grants -----------------------------------------------------------------

select ok(
  (select p.prosecdef and exists (
      select 1 from unnest(p.proconfig) as setting where setting in ('search_path=""', 'search_path=')
    )
   from pg_proc as p
   where p.oid = 'private.schedules_for(uuid, uuid[], date, date)'::regprocedure),
  'private.schedules_for is security definer with an empty search_path'
);
select ok(
  (select p.prosecdef and exists (
      select 1 from unnest(p.proconfig) as setting where setting in ('search_path=""', 'search_path=')
    )
   from pg_proc as p
   where p.oid = 'public.rpc_schedules_for(uuid, uuid[], date, date)'::regprocedure),
  'public.rpc_schedules_for is security definer with an empty search_path'
);
select ok(
  not pg_catalog.has_function_privilege('authenticated', 'private.schedules_for(uuid, uuid[], date, date)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'private.schedules_for(uuid, uuid[], date, date)', 'EXECUTE'),
  'private.schedules_for is not directly callable by clients'
);
select ok(
  pg_catalog.has_function_privilege('authenticated', 'public.rpc_schedules_for(uuid, uuid[], date, date)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'public.rpc_schedules_for(uuid, uuid[], date, date)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('public', 'public.rpc_schedules_for(uuid, uuid[], date, date)', 'EXECUTE'),
  'rpc_schedules_for is granted to authenticated only'
);

-- Same rows as the single read ----------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000005501', '1 minute');

select results_eq(
  $$select day, start_at, end_at from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005501', '40000000-0000-4000-8000-000000005502',
            '40000000-0000-4000-8000-000000005503', '40000000-0000-4000-8000-000000005504']::uuid[],
      '2027-03-22', '2027-04-04')
    where employee_id = '40000000-0000-4000-8000-000000005502' order by start_at$$,
  $$select day, start_at, end_at from public.rpc_schedule_for(
      '40000000-0000-4000-8000-000000005502', '2027-03-22', '2027-04-04') order by start_at$$,
  'employee with a night block over the DST change and a day override: same rows as the single read'
);
select results_eq(
  $$select day, start_at, end_at from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005501', '40000000-0000-4000-8000-000000005502',
            '40000000-0000-4000-8000-000000005503', '40000000-0000-4000-8000-000000005504']::uuid[],
      '2027-03-22', '2027-04-04')
    where employee_id = '40000000-0000-4000-8000-000000005503' order by start_at$$,
  $$select day, start_at, end_at from public.rpc_schedule_for(
      '40000000-0000-4000-8000-000000005503', '2027-03-22', '2027-04-04') order by start_at$$,
  'employee with a new schedule version inside the range: same rows as the single read'
);
select results_eq(
  $$select day, start_at, end_at from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005501', '40000000-0000-4000-8000-000000005502',
            '40000000-0000-4000-8000-000000005503', '40000000-0000-4000-8000-000000005504']::uuid[],
      '2027-03-22', '2027-04-04')
    where employee_id = '40000000-0000-4000-8000-000000005504' order by start_at$$,
  $$select day, start_at, end_at from public.rpc_schedule_for(
      '40000000-0000-4000-8000-000000005504', '2027-03-22', '2027-04-04') order by start_at$$,
  'leaver: same rows as the single read'
);
select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005501', '40000000-0000-4000-8000-000000005502',
            '40000000-0000-4000-8000-000000005503', '40000000-0000-4000-8000-000000005504']::uuid[],
      '2027-03-22', '2027-04-04')),
  (select
    (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000005501', '2027-03-22', '2027-04-04'))
    + (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000005502', '2027-03-22', '2027-04-04'))
    + (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000005503', '2027-03-22', '2027-04-04'))
    + (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000005504', '2027-03-22', '2027-04-04'))),
  'the batch has exactly the rows of the four single reads together'
);

-- The specific cases, stated in plain numbers ---------------------------------------------

select is(
  (select end_at from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-27', '2027-03-27')),
  '2027-03-28 04:00Z'::timestamptz,
  'the Saturday night block 22:00-06:00 over the switch to summer time ends 04:00 UTC (7 hours long)'
);
select results_eq(
  $$select start_at, end_at from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-30', '2027-03-30')$$,
  $$values ('2027-03-30 08:00Z'::timestamptz, '2027-03-30 10:00Z'::timestamptz)$$,
  'a day override replaces the weekday blocks'
);
select results_eq(
  $$select start_at from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005503']::uuid[],
      '2027-03-30', '2027-04-01') order by start_at$$,
  $$values ('2027-03-30 06:00Z'::timestamptz), ('2027-03-31 07:00Z'::timestamptz), ('2027-04-01 07:00Z'::timestamptz)$$,
  'the schedule version in force per day is used (08:00 until Tuesday, 09:00 from Wednesday)'
);
select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005504']::uuid[],
      '2027-03-31', '2027-04-04')),
  0::bigint,
  'no planned blocks after left_at'
);
select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005502', '40000000-0000-4000-8000-000000005502', null]::uuid[],
      '2027-03-22', '2027-03-28')),
  (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000005502', '2027-03-22', '2027-03-28')),
  'duplicate and null ids are ignored'
);
select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array[]::uuid[], '2027-03-22', '2027-03-28')),
  0::bigint,
  'no ids, no rows'
);

-- Tenancy -----------------------------------------------------------------------------------

select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005505', '40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-22', '2027-04-04')
    where employee_id = '40000000-0000-4000-8000-000000005505'),
  0::bigint,
  'an org A owner does not get an org B employee, even when asking for it'
);
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550b', array['40000000-0000-4000-8000-000000005505']::uuid[],
      '2027-03-22', '2027-04-04')$$,
  '42501', 'not_authorized', 'an org A owner cannot read through org B'
);
select pg_temp.login('00000000-0000-4000-8000-000000005505', '1 minute');
select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550b',
      array['40000000-0000-4000-8000-000000005502', '40000000-0000-4000-8000-000000005503']::uuid[],
      '2027-03-22', '2027-04-04')),
  0::bigint,
  'an org B owner does not get org A employees'
);
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-22', '2027-04-04')$$,
  '42501', 'not_authorized', 'an org B owner cannot read through org A'
);
select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550b', array['40000000-0000-4000-8000-000000005505']::uuid[],
      '2027-03-22', '2027-04-04')),
  (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000005505', '2027-03-22', '2027-04-04')),
  'an org B owner gets their own org'
);

-- MFA ---------------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000005501');
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-22', '2027-04-04')$$,
  '42501', 'not_authorized', 'an owner without MFA is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005501', '13 hours');
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-22', '2027-04-04')$$,
  '42501', 'not_authorized', 'an owner whose MFA is older than 12 hours is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005506');
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-22', '2027-04-04')$$,
  '42501', 'not_authorized', 'a manager without MFA is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005506', '1 minute');
select is(
  array(select distinct employee_id from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005501', '40000000-0000-4000-8000-000000005502',
            '40000000-0000-4000-8000-000000005503', '40000000-0000-4000-8000-000000005504']::uuid[],
      '2027-03-22', '2027-04-04') order by employee_id),
  array['40000000-0000-4000-8000-000000005502', '40000000-0000-4000-8000-000000005503']::uuid[],
  'a manager with fresh MFA only gets the employees of their own site'
);

-- Employees ------------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000005502');
select is(
  array(select distinct employee_id from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array['40000000-0000-4000-8000-000000005502', '40000000-0000-4000-8000-000000005503']::uuid[],
      '2027-03-22', '2027-04-04') order by employee_id),
  array['40000000-0000-4000-8000-000000005502']::uuid[],
  'an employee only gets their own rows (no MFA needed for that)'
);
select is(
  (select count(*) from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005503']::uuid[],
      '2027-03-22', '2027-04-04')),
  0::bigint,
  'an employee asking for a colleague gets nothing'
);
reset role;
update public.memberships set status = 'suspended' where id = '30000000-0000-4000-8000-000000005504';
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000005504');
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005504']::uuid[],
      '2027-03-22', '2027-04-04')$$,
  '42501', 'not_authorized', 'a suspended membership is refused'
);

-- Input limits ------------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000005501', '1 minute');
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array(select gen_random_uuid() from generate_series(1, 501)), '2027-03-22', '2027-04-04')$$,
  '22023', 'invalid_request', 'more than 500 ids are refused'
);
select lives_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a',
      array(select gen_random_uuid() from generate_series(1, 500)), '2027-03-22', '2027-04-04')$$,
  '500 ids are fine'
);
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', null::uuid[], '2027-03-22', '2027-04-04')$$,
  '22023', 'invalid_request', 'a null id list is refused'
);
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-04-04', '2027-03-22')$$,
  '22023', 'invalid_range', 'a reversed range is refused'
);
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-01-01', '2027-04-04')$$,
  '22023', 'invalid_range', 'a range longer than 93 days is refused'
);

reset role;
set local role anon;
select throws_ok(
  $$select * from public.rpc_schedules_for(
      '10000000-0000-4000-8000-00000000550a', array['40000000-0000-4000-8000-000000005502']::uuid[],
      '2027-03-22', '2027-04-04')$$,
  '42501', null, 'anon cannot call it'
);
reset role;

select * from finish();
rollback;
