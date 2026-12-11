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
create function pg_temp.login(p_sub text, p_mfa_age interval default null, p_extra jsonb default '{}')
returns void
language plpgsql
as $$
declare
  v_now bigint := extract(epoch from now())::bigint;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(
    jsonb_build_object(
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
    ) || p_extra
  )::text, true);
end;
$$;

select plan(29);

-- Fixtures (rolled back). Org A, site A1, employees u1..u13 and u15 (all at A1);
-- org B, site B1, employee u14. Every employee has one job:
--   u1 live cap · u2 and u14 unaffected by it · u3 a three-day offline queue
--   u4 kiosk events · u5 offline rows · u7 offline cap 100 · u15 offline cap boundary
--   u8 and u13 offline correction cap · u9 u10 u11 u12 manual correction cap.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000026' || lpad(n::text, 2, '0'))::uuid, 'clock-rate-limit-u' || n || '@example.test'
from generate_series(1, 15) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000260a', 'Rate limit org A'),
  ('10000000-0000-4000-8000-00000000260b', 'Rate limit org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000026a1', '10000000-0000-4000-8000-00000000260a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000026b1', '10000000-0000-4000-8000-00000000260b', 'Site B1');

insert into public.memberships (organization_id, user_id, role, status)
select
  case when n = 14 then '10000000-0000-4000-8000-00000000260b' else '10000000-0000-4000-8000-00000000260a' end::uuid,
  ('00000000-0000-4000-8000-0000000026' || lpad(n::text, 2, '0'))::uuid,
  'employee',
  'active'
from generate_series(1, 15) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-0000000026' || lpad(n::text, 2, '0'))::uuid,
  case when n = 14 then '10000000-0000-4000-8000-00000000260b' else '10000000-0000-4000-8000-00000000260a' end::uuid,
  ('00000000-0000-4000-8000-0000000026' || lpad(n::text, 2, '0'))::uuid,
  'Rate limit employee ' || n
from generate_series(1, 15) as n;

insert into public.site_assignments (organization_id, site_id, employee_id)
select
  case when n = 14 then '10000000-0000-4000-8000-00000000260b' else '10000000-0000-4000-8000-00000000260a' end::uuid,
  case when n = 14 then '20000000-0000-4000-8000-0000000026b1' else '20000000-0000-4000-8000-0000000026a1' end::uuid,
  ('40000000-0000-4000-8000-0000000026' || lpad(n::text, 2, '0'))::uuid
from generate_series(1, 15) as n;

-- A kiosk device for the kiosk events (the append function only needs its id).
insert into public.kiosk_devices (id, organization_id, site_id, name, created_by) values
  ('60000000-0000-4000-8000-0000000026d1', '10000000-0000-4000-8000-00000000260a',
   '20000000-0000-4000-8000-0000000026a1', 'Ingang', '00000000-0000-4000-8000-000000002601');

-- Offline rows already stored (direct insert, as the append trigger stamps them):
-- u5 twelve (never counted for the live cap), u7 100 and u15 99 (the hourly offline cap; the 300 per 24 hours cannot be tested, server_at is stamped by the trigger).
-- Alternating types ending in "off", captured 71 hours back in 10-minute steps.
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, client_captured_at,
  source, actor_user_id, idempotency_key, prev_hash, hash, offline)
select '10000000-0000-4000-8000-00000000260a', '20000000-0000-4000-8000-0000000026a1',
  ('40000000-0000-4000-8000-0000000026' || lpad(u::text, 2, '0'))::uuid,
  case when (n % 2 = 1) = (u <> 15) then 'clock_in' else 'clock_out' end,
  now() - interval '71 hours' + n * interval '10 minutes',
  now() - interval '71 hours' + n * interval '10 minutes',
  'app', ('00000000-0000-4000-8000-0000000026' || lpad(u::text, 2, '0'))::uuid,
  md5('p26-seed-u' || u || '-' || n)::uuid, '\x00', '\x00', true
from (values (5, 12), (7, 100), (15, 99)) as seeds (u, total)
cross join lateral generate_series(1, seeds.total) as n;

-- Correction requests already created, all withdrawn so none is pending:
-- u9 20 and u10 19 within the hour, u11 20 two hours ago, u12 20 made by the
-- offline sync (u8 and u13 too, they need the offline count only).
insert into public.correction_requests (organization_id, employee_id, requested_by, kind, proposed, reason,
  status, decided_by, decided_at, created_at, offline, idempotency_key, offline_reason)
select '10000000-0000-4000-8000-00000000260a',
  ('40000000-0000-4000-8000-0000000026' || lpad(u::text, 2, '0'))::uuid,
  ('00000000-0000-4000-8000-0000000026' || lpad(u::text, 2, '0'))::uuid,
  'add',
  jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
    'type', 'clock_out', 'occurred_at', now() - n * interval '1 day',
    'site_id', '20000000-0000-4000-8000-0000000026a1'))),
  'Vergeten', 'withdrawn',
  ('00000000-0000-4000-8000-0000000026' || lpad(u::text, 2, '0'))::uuid, now(),
  case when u = 11 then now() - interval '2 hours' else now() - interval '5 minutes' end,
  u in (8, 12, 13),
  case when u in (8, 12, 13) then gen_random_uuid() end,
  case when u in (8, 12, 13) then 'later_event_exists' end
from (values (8, 20), (9, 20), (10, 19), (11, 20), (12, 20), (13, 20)) as seeds (u, total)
cross join lateral generate_series(1, seeds.total) as n;

create temporary table r (label text, outcome text, event_id uuid, correction_id uuid, reason text) on commit drop;
grant select, insert on r to authenticated;

create function pg_temp.sync(p_label text, p_type text, p_key uuid, p_captured timestamptz)
returns void
language sql
as $$
  insert into r
  select p_label, result.*
  from public.rpc_clock_offline(p_type, p_key, '20000000-0000-4000-8000-0000000026a1', p_captured) as result;
$$;

select ok(
  exists (
    select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'clock_events'
      and indexname = 'clock_events_employee_server_at_idx'
      and indexdef like '%(organization_id, employee_id, server_at)%'
  ),
  'an index on (organization_id, employee_id, server_at) supports the counts'
);

-- Live clocking: 12 presses in 10 minutes, the 13th is refused ----------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002601');

select lives_ok(
  $$select public.rpc_clock(case when n % 2 = 1 then 'clock_in' else 'clock_out' end,
      md5('p26-live-' || n)::uuid, '20000000-0000-4000-8000-0000000026a1')
    from generate_series(1, 12) as n$$,
  'twelve presses in a row (three full shifts with breaks) are all accepted'
);

reset role;
select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000002601'),
  12::bigint, 'twelve events are stored'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002601');
select throws_ok(
  $$select public.rpc_clock('clock_in', md5('p26-live-13')::uuid, '20000000-0000-4000-8000-0000000026a1')$$,
  '54000', 'clock_rate_limited', 'the 13th press within 10 minutes is refused with 54000'
);

reset role;
select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000002601'),
  12::bigint, 'the refused press stored nothing'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002601');
select results_eq(
  $$select id from public.rpc_clock('clock_out', md5('p26-live-12')::uuid, '20000000-0000-4000-8000-0000000026a1')$$,
  $$select id from public.clock_events where idempotency_key = md5('p26-live-12')::uuid$$,
  'a retry of an accepted press still returns its event, even over the limit'
);

-- Nobody else is affected: another employee of the org, and an employee of another org.
select pg_temp.login('00000000-0000-4000-8000-000000002602');
select lives_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000026a1')$$,
  'another employee of the same organization clocks in'
);
select pg_temp.login('00000000-0000-4000-8000-000000002614');
select lives_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000026b1')$$,
  'an employee of another organization clocks in'
);

-- The kiosk is unchanged: not limited, and its events do not count for the app --------------------

reset role;
select lives_ok(
  $$select private.append_live_event('10000000-0000-4000-8000-00000000260a', '40000000-0000-4000-8000-000000002601',
      '20000000-0000-4000-8000-0000000026a1', 'clock_in', gen_random_uuid(), null, 'kiosk', null,
      '60000000-0000-4000-8000-0000000026d1', null)$$,
  'the kiosk clocks in an employee who is at the app limit'
);
select lives_ok(
  $$select private.append_live_event('10000000-0000-4000-8000-00000000260a', '40000000-0000-4000-8000-000000002604',
      '20000000-0000-4000-8000-0000000026a1', case when n % 2 = 1 then 'clock_in' else 'clock_out' end,
      gen_random_uuid(), null, 'kiosk', null, '60000000-0000-4000-8000-0000000026d1', null)
    from generate_series(1, 14) as n$$,
  'fourteen kiosk presses in a row are all accepted'
);
select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000002604' and source = 'kiosk'),
  14::bigint, 'all fourteen kiosk events are stored'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002604');
select lives_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000026a1')$$,
  'kiosk events do not count towards the app limit'
);
select pg_temp.login('00000000-0000-4000-8000-000000002605');
select lives_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000026a1')$$,
  'offline events do not count towards the live app limit'
);
reset role;

-- Offline: a three-day queue syncs, a replay script is capped --------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002603');
select pg_temp.sync('q1', 'clock_in', md5('p26-q1')::uuid, now() - interval '70 hours');
select pg_temp.sync('q2', 'clock_out', md5('p26-q2')::uuid, now() - interval '62 hours');
select pg_temp.sync('q3', 'clock_in', md5('p26-q3')::uuid, now() - interval '46 hours');
select pg_temp.sync('q4', 'clock_out', md5('p26-q4')::uuid, now() - interval '38 hours');
select pg_temp.sync('q5', 'clock_in', md5('p26-q5')::uuid, now() - interval '22 hours');
select pg_temp.sync('q6', 'clock_out', md5('p26-q6')::uuid, now() - interval '14 hours');
reset role;

select results_eq(
  $$select count(*) filter (where outcome = 'recorded'), count(*) from r where label like 'q_'$$,
  $$values (6::bigint, 6::bigint)$$,
  'a three-day offline queue is synced in one go: all six entries recorded'
);
select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000002603' and offline),
  6::bigint, 'six offline events are stored'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002607');
select throws_ok(
  $$select * from public.rpc_clock_offline('clock_in', gen_random_uuid(),
      '20000000-0000-4000-8000-0000000026a1', now() - interval '5 minutes')$$,
  '54000', 'clock_rate_limited', 'with 100 offline events in the last hour, another is refused with 54000'
);
select pg_temp.sync('replay', 'clock_in', md5('p26-seed-u7-1')::uuid, now() - interval '71 hours' + interval '10 minutes');
reset role;

select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000002607'),
  100::bigint, 'the refused offline press stored nothing'
);
select results_eq(
  $$select r.outcome, r.event_id = event.id
    from r join public.clock_events as event on event.idempotency_key = md5('p26-seed-u7-1')::uuid
    where r.label = 'replay'$$,
  $$values ('recorded'::text, true)$$,
  'a replay of an entry that was already recorded still answers over the cap'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002603');
select pg_temp.sync('other', 'clock_in', md5('p26-other')::uuid, now() - interval '1 hour');
select results_eq(
  $$select outcome from r where label = 'other'$$,
  $$values ('recorded'::text)$$,
  'another employee is not affected by that cap'
);

-- Boundary: the 100th offline event of the hour is accepted, the 101st is not.
select pg_temp.login('00000000-0000-4000-8000-000000002615');
select pg_temp.sync('b200', 'clock_in', md5('p26-b200')::uuid, now() - interval '5 minutes');
select results_eq(
  $$select outcome from r where label = 'b200'$$,
  $$values ('recorded'::text)$$,
  'with 99 stored the next offline event is accepted (the 100th)'
);
select throws_ok(
  $$select * from public.rpc_clock_offline('clock_out', gen_random_uuid(),
      '20000000-0000-4000-8000-0000000026a1', now() - interval '1 minute')$$,
  '54000', 'clock_rate_limited', 'and the next one is refused'
);

-- Offline correction requests: 20 created per hour ------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000002608');
select throws_ok(
  $$select * from public.rpc_clock_offline('clock_out', gen_random_uuid(),
      '20000000-0000-4000-8000-0000000026a1', now() - interval '1 hour')$$,
  '54000', 'correction_rate_limited', 'an event that needs a request is refused after 20 offline requests in an hour'
);
reset role;
select is(
  (select count(*) from public.correction_requests where employee_id = '40000000-0000-4000-8000-000000002608'),
  20::bigint, 'and no request was created'
);

-- A late but valid event is still recorded (without its adjust request) at the cap.
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002613');
select pg_temp.sync('late', 'clock_in', md5('p26-late')::uuid, now() - interval '6 hours');
reset role;
select results_eq(
  $$select outcome, event_id is not null, correction_id is null, reason from r where label = 'late'$$,
  $$values ('recorded'::text, true, true, 'offline_skew'::text)$$,
  'a late offline event over the request cap is recorded without a request, never lost'
);

-- Manual correction requests: 20 created per hour, withdrawn ones included ----------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002609');
select throws_ok(
  $$select public.rpc_request_correction('add', '{}', jsonb_build_object('events', jsonb_build_array(
      jsonb_build_object('type', 'clock_in', 'occurred_at', now() - interval '5 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'),
      jsonb_build_object('type', 'clock_out', 'occurred_at', now() - interval '4 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'))), 'Vergeten')$$,
  '54000', 'correction_rate_limited', 'a 21st request within the hour is refused, although none is pending'
);

select pg_temp.login('00000000-0000-4000-8000-000000002610');
select lives_ok(
  $$select public.rpc_request_correction('add', '{}', jsonb_build_object('events', jsonb_build_array(
      jsonb_build_object('type', 'clock_in', 'occurred_at', now() - interval '5 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'),
      jsonb_build_object('type', 'clock_out', 'occurred_at', now() - interval '4 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'))), 'Vergeten')$$,
  'with 19 created in the hour the 20th is accepted'
);
select throws_ok(
  $$select public.rpc_request_correction('add', '{}', jsonb_build_object('events', jsonb_build_array(
      jsonb_build_object('type', 'clock_in', 'occurred_at', now() - interval '3 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'),
      jsonb_build_object('type', 'clock_out', 'occurred_at', now() - interval '2 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'))), 'Vergeten')$$,
  '54000', 'correction_rate_limited', 'and the next one is refused'
);

select pg_temp.login('00000000-0000-4000-8000-000000002611');
select lives_ok(
  $$select public.rpc_request_correction('add', '{}', jsonb_build_object('events', jsonb_build_array(
      jsonb_build_object('type', 'clock_in', 'occurred_at', now() - interval '5 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'),
      jsonb_build_object('type', 'clock_out', 'occurred_at', now() - interval '4 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'))), 'Vergeten')$$,
  'requests created more than an hour ago do not count'
);

select pg_temp.login('00000000-0000-4000-8000-000000002612');
select lives_ok(
  $$select public.rpc_request_correction('add', '{}', jsonb_build_object('events', jsonb_build_array(
      jsonb_build_object('type', 'clock_in', 'occurred_at', now() - interval '5 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'),
      jsonb_build_object('type', 'clock_out', 'occurred_at', now() - interval '4 hours',
        'site_id', '20000000-0000-4000-8000-0000000026a1'))), 'Vergeten')$$,
  'requests made by the offline sync do not block a manual request'
);
reset role;

select * from finish();
rollback;
