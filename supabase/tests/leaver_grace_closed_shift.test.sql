begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

-- P48 (ADR 010): for 30 days after left_at a manager may still correct a leaver's
-- hours up to left_at (rpc_manager_correct, and approving a pending request);
-- never events after left_at, never after day 30, never for anonymised people.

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

-- The organization's (Brussels) date n days ago, and local noon of it.
create function pg_temp.bdate(p_days integer)
returns date
language sql
as $$ select (now() at time zone 'Europe/Brussels')::date - p_days; $$;

create function pg_temp.noon(p_days integer)
returns timestamptz
language sql
as $$ select (pg_temp.bdate(p_days)::timestamp + time '12:00') at time zone 'Europe/Brussels'; $$;

-- Items 'type:days:hours': that type at local noon of n days ago, plus the hours.
create function pg_temp.add_local(p_site uuid, variadic p_items text[])
returns jsonb
language sql
as $$
  select jsonb_build_object('events', jsonb_agg(jsonb_build_object(
    'type', split_part(item, ':', 1),
    'occurred_at', pg_temp.noon(split_part(item, ':', 2)::integer) + (split_part(item, ':', 3) || ' hours')::interval,
    'site_id', p_site
  ) order by ordinal))
  from unnest(p_items) with ordinality as items (item, ordinal);
$$;

create function pg_temp.adjust_local(p_target uuid, p_days integer, p_hours integer)
returns jsonb
language sql
as $$
  select jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
    'target_event_id', p_target,
    'occurred_at', pg_temp.noon(p_days) + (p_hours || ' hours')::interval)));
$$;

select plan(10);

-- Fixtures (rolled back). Org A: owner u1, employee u2 (only requests). Leaver l (no
-- login) left 5 days ago: a closed shift on day 10 and a closed shift on left_at (day 5).
-- Active employee a (no login): a closed shift on day 10.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000049' || lpad(n::text, 2, '0'))::uuid, 'leaver-closed-u' || n || '@example.test'
from generate_series(1, 2) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-000000004901', 'Leaver Closed Org A');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-000000004901', '10000000-0000-4000-8000-000000004901', 'Site A1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000004901', '10000000-0000-4000-8000-000000004901', '00000000-0000-4000-8000-000000004901', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000004902', '10000000-0000-4000-8000-000000004901', '00000000-0000-4000-8000-000000004902', 'employee', 'active');

insert into public.employees (id, organization_id, user_id, display_name, active, left_at) values
  ('40000000-0000-4000-8000-000000004911', '10000000-0000-4000-8000-000000004901', null, 'Leaver', false, pg_temp.bdate(5)),
  ('40000000-0000-4000-8000-000000004912', '10000000-0000-4000-8000-000000004901', null, 'Active', true, null);

insert into public.site_assignments (organization_id, site_id, employee_id) values
  ('10000000-0000-4000-8000-000000004901', '20000000-0000-4000-8000-000000004901', '40000000-0000-4000-8000-000000004911'),
  ('10000000-0000-4000-8000-000000004901', '20000000-0000-4000-8000-000000004901', '40000000-0000-4000-8000-000000004912');

insert into public.clock_events (
  id, organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key, prev_hash, hash
)
select id::uuid, '10000000-0000-4000-8000-000000004901', '20000000-0000-4000-8000-000000004901', employee::uuid, type,
  pg_temp.noon(days) + (hours || ' hours')::interval,
  'correction', '00000000-0000-4000-8000-000000004901', gen_random_uuid(), '\x00', '\x00'
from (values
  ('e0000000-0000-4000-8000-000000490101', '40000000-0000-4000-8000-000000004911', 'clock_in', 10, -4),
  ('e0000000-0000-4000-8000-000000490102', '40000000-0000-4000-8000-000000004911', 'clock_out', 10, 4),
  ('e0000000-0000-4000-8000-000000490103', '40000000-0000-4000-8000-000000004911', 'clock_in', 5, -4),
  ('e0000000-0000-4000-8000-000000490104', '40000000-0000-4000-8000-000000004911', 'clock_out', 5, 4),
  ('e0000000-0000-4000-8000-000000490201', '40000000-0000-4000-8000-000000004912', 'clock_in', 10, -4),
  ('e0000000-0000-4000-8000-000000490202', '40000000-0000-4000-8000-000000004912', 'clock_out', 10, 4)
) as fixture (id, employee, type, days, hours);

-- Two pending requests of the employee side for the leaver: p1 leaves a shift open,
-- p2 adds a closed shift.
insert into public.correction_requests (id, organization_id, employee_id, requested_by, kind, proposed, reason) values
  ('50000000-0000-4000-8000-000000004901', '10000000-0000-4000-8000-000000004901', '40000000-0000-4000-8000-000000004911',
    '00000000-0000-4000-8000-000000004902', 'add',
    pg_temp.add_local('20000000-0000-4000-8000-000000004901', 'clock_in:5:6'), 'Vergeten'),
  ('50000000-0000-4000-8000-000000004902', '10000000-0000-4000-8000-000000004901', '40000000-0000-4000-8000-000000004911',
    '00000000-0000-4000-8000-000000004902', 'add',
    pg_temp.add_local('20000000-0000-4000-8000-000000004901', 'clock_in:13:-3', 'clock_out:13:3'), 'Vergeten');

-- A leaver may not end up with an open shift (manager_correct) -------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004901', '1 minute');

select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004911', 'remove',
    array['e0000000-0000-4000-8000-000000490104']::uuid[], '{}', 'Verkeerd')$$,
  '55000', 'open_shift', 'voiding the last clock_out of a leaver is refused'
);
reset role;
select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000004911'),
  4::bigint, 'nothing was appended by the refused void'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004901', '1 minute');

select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004911', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004901', 'clock_in:5:6'), 'Vergeten')$$,
  '55000', 'open_shift', 'a lone clock_in on the day of left_at is refused'
);
reset role;
select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000004911'),
  4::bigint, 'nothing was appended by the refused clock_in'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004901', '1 minute');

select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004911', 'adjust',
    array['e0000000-0000-4000-8000-000000490104'::uuid],
    pg_temp.adjust_local('e0000000-0000-4000-8000-000000490104', 5, 5), 'Later vertrokken')$$,
  'a correction that keeps the shift closed still works'
);
select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004911', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004901', 'clock_in:12:-4', 'clock_out:12:4'), 'Vergeten')$$,
  'adding a closed shift for a leaver still works'
);

-- The approval of a request (decide_correction) -------------------------------------------

select throws_ok(
  $$select public.rpc_decide_correction('50000000-0000-4000-8000-000000004901', 'approved')$$,
  '55000', 'open_shift', 'approving a request that leaves a leaver''s shift open is refused'
);
reset role;
select results_eq(
  $$select request.status, (select count(*) from public.clock_events as event where event.correction_id = request.id)
    from public.correction_requests as request where request.id = '50000000-0000-4000-8000-000000004901'$$,
  $$values ('pending'::text, 0::bigint)$$,
  'the refused request stays pending and appended nothing'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004901', '1 minute');

select results_eq(
  $$select status from public.rpc_decide_correction('50000000-0000-4000-8000-000000004902', 'approved')$$,
  $$values ('approved'::text)$$,
  'approving a request that keeps the shift closed works'
);

-- Active employees are unaffected -------------------------------------------------------------

select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004912', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004901', 'clock_in:2:0'), 'Vergeten uit te klokken')$$,
  'a correction may leave an active employee with an open shift'
);
reset role;

select * from finish();
rollback;
