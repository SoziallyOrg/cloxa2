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

select plan(17);

-- Fixtures (rolled back). Org A: owner u1, employee u2 (clocked in and out
-- recently), employee u3 (only an old event), manager u4 (manages site A1 with
-- u2), employee u6 (site A2, a recent event). Org B: owner u5 (a recent event).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000560' || n)::uuid, 'lastclock-u' || n || '@example.test'
from generate_series(1, 6) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000560a', 'Last clock Org A'),
  ('10000000-0000-4000-8000-00000000560b', 'Last clock Org B');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-00000000560' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000560b' else '10000000-0000-4000-8000-00000000560a' end::uuid,
  ('00000000-0000-4000-8000-00000000560' || n)::uuid,
  (array['owner', 'employee', 'employee', 'manager', 'owner', 'employee'])[n],
  'active'
from generate_series(1, 6) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-00000000560' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000560b' else '10000000-0000-4000-8000-00000000560a' end::uuid,
  ('00000000-0000-4000-8000-00000000560' || n)::uuid,
  'Last clock employee ' || n
from generate_series(1, 6) as n;

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000056a1', '10000000-0000-4000-8000-00000000560a', 'Last clock A1'),
  ('20000000-0000-4000-8000-0000000056a2', '10000000-0000-4000-8000-00000000560a', 'Last clock A2'),
  ('20000000-0000-4000-8000-0000000056b1', '10000000-0000-4000-8000-00000000560b', 'Last clock B1');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a1', '40000000-0000-4000-8000-000000005602', null),
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a1', '40000000-0000-4000-8000-000000005603', null),
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a2', '40000000-0000-4000-8000-000000005606', null),
  ('10000000-0000-4000-8000-00000000560b', '20000000-0000-4000-8000-0000000056b1', '40000000-0000-4000-8000-000000005605', null),
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a1', null, '30000000-0000-4000-8000-000000005604');

insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id,
  idempotency_key)
values
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a1', '40000000-0000-4000-8000-000000005602',
   'clock_in', now() - interval '26 hours', 'correction', '00000000-0000-4000-8000-000000005601', gen_random_uuid()),
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a1', '40000000-0000-4000-8000-000000005602',
   'clock_out', now() - interval '18 hours', 'correction', '00000000-0000-4000-8000-000000005601', gen_random_uuid()),
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a1', '40000000-0000-4000-8000-000000005603',
   'clock_in', now() - interval '3 days', 'correction', '00000000-0000-4000-8000-000000005601', gen_random_uuid()),
  ('10000000-0000-4000-8000-00000000560a', '20000000-0000-4000-8000-0000000056a2', '40000000-0000-4000-8000-000000005606',
   'clock_in', now() - interval '1 hour', 'correction', '00000000-0000-4000-8000-000000005601', gen_random_uuid()),
  ('10000000-0000-4000-8000-00000000560b', '20000000-0000-4000-8000-0000000056b1', '40000000-0000-4000-8000-000000005605',
   'clock_in', now() - interval '1 hour', 'correction', '00000000-0000-4000-8000-000000005605', gen_random_uuid());

-- Structure and grants -----------------------------------------------------------------

select ok(
  (select p.prosecdef and exists (
      select 1 from unnest(p.proconfig) as setting where setting in ('search_path=""', 'search_path=')
    )
   from pg_proc as p
   where p.oid = 'private.last_clock_events(uuid, uuid[], timestamptz)'::regprocedure),
  'private.last_clock_events is security definer with an empty search_path'
);
select ok(
  not pg_catalog.has_function_privilege('authenticated', 'private.last_clock_events(uuid, uuid[], timestamptz)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'private.last_clock_events(uuid, uuid[], timestamptz)', 'EXECUTE'),
  'private.last_clock_events is not directly callable by clients'
);
select ok(
  pg_catalog.has_function_privilege('authenticated', 'public.rpc_last_clock_events(uuid, uuid[], timestamptz)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'public.rpc_last_clock_events(uuid, uuid[], timestamptz)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('public', 'public.rpc_last_clock_events(uuid, uuid[], timestamptz)', 'EXECUTE'),
  'rpc_last_clock_events is granted to authenticated only'
);

-- Owner ---------------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000005601', '1 minute');

select results_eq(
  $$select employee_id, occurred_at from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a',
      array['40000000-0000-4000-8000-000000005601', '40000000-0000-4000-8000-000000005602',
            '40000000-0000-4000-8000-000000005603', '40000000-0000-4000-8000-000000005606']::uuid[],
      now() - interval '2 days') order by employee_id$$,
  $$select employee_id, max(occurred_at) from public.clock_events
    where employee_id in ('40000000-0000-4000-8000-000000005602', '40000000-0000-4000-8000-000000005606')
    group by employee_id order by employee_id$$,
  'the newest event per person since the cut-off; nobody without one, nobody with only older events'
);
select is(
  (select occurred_at from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a', array['40000000-0000-4000-8000-000000005602']::uuid[],
      now() - interval '2 days')),
  (select occurred_at from public.clock_events
    where employee_id = '40000000-0000-4000-8000-000000005602' and type = 'clock_out'),
  'the newest of several events is returned (the clock-out, not the clock-in)'
);
select is(
  (select count(*) from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a',
      array['40000000-0000-4000-8000-000000005602', '40000000-0000-4000-8000-000000005602', null]::uuid[],
      now() - interval '2 days')),
  1::bigint,
  'duplicate and null ids are ignored'
);

-- Tenancy -------------------------------------------------------------------------------------

select is(
  (select count(*) from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a',
      array['40000000-0000-4000-8000-000000005605', '40000000-0000-4000-8000-000000005602']::uuid[],
      now() - interval '2 days') where employee_id = '40000000-0000-4000-8000-000000005605'),
  0::bigint,
  'an org A owner does not get an org B employee, even when asking for it'
);
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560b', array['40000000-0000-4000-8000-000000005605']::uuid[],
      now() - interval '2 days')$$,
  '42501', 'not_authorized', 'an org A owner cannot read through org B'
);
select pg_temp.login('00000000-0000-4000-8000-000000005605', '1 minute');
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a', array['40000000-0000-4000-8000-000000005602']::uuid[],
      now() - interval '2 days')$$,
  '42501', 'not_authorized', 'an org B owner cannot read through org A'
);

-- MFA and visibility ---------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000005601');
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a', array['40000000-0000-4000-8000-000000005602']::uuid[],
      now() - interval '2 days')$$,
  '42501', 'not_authorized', 'an owner without MFA is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005604');
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a', array['40000000-0000-4000-8000-000000005602']::uuid[],
      now() - interval '2 days')$$,
  '42501', 'not_authorized', 'a manager without MFA is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005604', '1 minute');
select is(
  array(select employee_id from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a',
      array['40000000-0000-4000-8000-000000005602', '40000000-0000-4000-8000-000000005606']::uuid[],
      now() - interval '2 days') order by employee_id),
  array['40000000-0000-4000-8000-000000005602']::uuid[],
  'a manager with fresh MFA only gets the employees of their own site'
);
select pg_temp.login('00000000-0000-4000-8000-000000005602');
select is(
  array(select employee_id from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a',
      array['40000000-0000-4000-8000-000000005602', '40000000-0000-4000-8000-000000005606']::uuid[],
      now() - interval '2 days') order by employee_id),
  array['40000000-0000-4000-8000-000000005602']::uuid[],
  'an employee only gets their own row'
);

-- Input limits -------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000005601', '1 minute');
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a',
      array(select gen_random_uuid() from generate_series(1, 501)), now() - interval '2 days')$$,
  '22023', 'invalid_request', 'more than 500 ids are refused'
);
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a', null::uuid[], now() - interval '2 days')$$,
  '22023', 'invalid_request', 'a null id list is refused'
);
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a', array['40000000-0000-4000-8000-000000005602']::uuid[], null)$$,
  '22023', 'invalid_request', 'a missing cut-off is refused'
);

reset role;
set local role anon;
select throws_ok(
  $$select * from public.rpc_last_clock_events(
      '10000000-0000-4000-8000-00000000560a', array['40000000-0000-4000-8000-000000005602']::uuid[],
      now() - interval '2 days')$$,
  '42501', null, 'anon cannot call it'
);
reset role;

select * from finish();
rollback;
