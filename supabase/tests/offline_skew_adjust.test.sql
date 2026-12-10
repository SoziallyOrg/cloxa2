begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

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

select plan(36);

-- Fixtures (rolled back). Org A (default skew, 240 minutes): owner u1;
-- employees u2 (late clock-out), u3 (late but invalid, outside the window),
-- u4 (in time, pending cap), all at site A1. Org B: owner u5 at site B1.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000250' || n)::uuid, 'offline-skew-adjust-u' || n || '@example.test'
from generate_series(1, 5) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000250a', 'Skew adjust org A'),
  ('10000000-0000-4000-8000-00000000250b', 'Skew adjust org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000025a1', '10000000-0000-4000-8000-00000000250a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000025b1', '10000000-0000-4000-8000-00000000250b', 'Site B1');

insert into public.memberships (organization_id, user_id, role, status)
select
  case when n = 5 then '10000000-0000-4000-8000-00000000250b' else '10000000-0000-4000-8000-00000000250a' end::uuid,
  ('00000000-0000-4000-8000-00000000250' || n)::uuid,
  case when n in (1, 5) then 'owner' else 'employee' end,
  'active'
from generate_series(1, 5) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-00000000250' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000250b' else '10000000-0000-4000-8000-00000000250a' end::uuid,
  ('00000000-0000-4000-8000-00000000250' || n)::uuid, 'Skew adjust employee ' || n
from generate_series(1, 5) as n;

insert into public.site_assignments (organization_id, site_id, employee_id)
select '10000000-0000-4000-8000-00000000250a', '20000000-0000-4000-8000-0000000025a1',
  ('40000000-0000-4000-8000-00000000250' || n)::uuid
from generate_series(2, 4) as n;

create temporary table r (label text, outcome text, event_id uuid, correction_id uuid, reason text) on commit drop;
grant select, insert on r to authenticated;

create function pg_temp.sync(p_label text, p_type text, p_key text, p_captured timestamptz)
returns void
language sql
as $$
  insert into r
  select p_label, result.*
  from public.rpc_clock_offline(p_type, p_key::uuid, '20000000-0000-4000-8000-0000000025a1', p_captured) as result;
$$;

select has_function(
  'public', 'rpc_clock_offline', array['text', 'uuid', 'uuid', 'timestamp with time zone', 'text'],
  'rpc_clock_offline keeps its signature, so old clients keep working'
);

-- u2: clocked in on time, the clock-out reaches the server five hours late ---------------------

-- The clock-in synced quickly: allow it at its captured time, then back to the default.
update public.organizations set settings = settings || '{"offline_max_skew_minutes": 4320}'
where id = '10000000-0000-4000-8000-00000000250a';

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002502');
select pg_temp.sync('in', 'clock_in', '50000000-0000-4000-8000-000000002501', now() - interval '9 hours');
reset role;

update public.organizations set settings = settings - 'offline_max_skew_minutes'
where id = '10000000-0000-4000-8000-00000000250a';

select results_eq(
  $$select outcome, correction_id, reason from r where label = 'in'$$,
  $$values ('recorded'::text, null::uuid, null::text)$$,
  'setup: the clock-in is recorded at its captured time'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002502');
select pg_temp.sync('out', 'clock_out', '50000000-0000-4000-8000-000000002502', now() - interval '5 hours');

select results_eq(
  $$select outcome, event_id is not null, correction_id is not null, reason from r where label = 'out'$$,
  $$values ('recorded'::text, true, true, 'offline_skew'::text)$$,
  'a late but valid clock-out is recorded, with a request (offline_skew)'
);
select results_eq(
  $$select type, source, offline, occurred_at = server_at, client_captured_at
    from public.clock_events where id = (select event_id from r where label = 'out')$$,
  $$values ('clock_out'::text, 'app'::text, true, true, now() - interval '5 hours')$$,
  'the event stands at the server time, offline, with the device time kept as captured'
);
select is(
  (select count(*) from public.clock_events where idempotency_key = '50000000-0000-4000-8000-000000002502'),
  1::bigint, 'exactly one event for the key'
);
select results_eq(
  $$select kind, status, offline, offline_reason, origin, target_event_ids = array[(select event_id from r where label = 'out')],
      proposed #>> '{events,0,target_event_id}' = (select event_id from r where label = 'out')::text,
      (proposed #>> '{events,0,occurred_at}')::timestamptz, idempotency_key
    from public.correction_requests where id = (select correction_id from r where label = 'out')$$,
  $$values ('adjust'::text, 'pending'::text, true, 'offline_skew'::text, 'employee'::text, true, true,
      now() - interval '5 hours', '50000000-0000-4000-8000-000000002502'::uuid)$$,
  'one pending adjust of that event to the captured time, visible to the employee'
);
select is(
  (select count(*) from public.correction_requests where idempotency_key = '50000000-0000-4000-8000-000000002502'),
  1::bigint, 'exactly one request for the key'
);
select ok(
  not exists (
    select 1 from public.clock_events
    where employee_id = '40000000-0000-4000-8000-000000002502'
      and occurred_at > (select occurred_at from public.clock_events where id = (select event_id from r where label = 'out'))
  ),
  'the clock-out is the latest event: the shift is closed'
);

-- Replays: same event, same request; a different type with the key is refused.
select pg_temp.sync('out again', 'clock_out', '50000000-0000-4000-8000-000000002502', now() - interval '5 hours');
select results_eq(
  $$select outcome, event_id, correction_id, reason from r where label = 'out again'$$,
  $$select outcome, event_id, correction_id, reason from r where label = 'out'$$,
  'a replay returns the same event and the same request'
);
select throws_ok(
  $$select * from public.rpc_clock_offline('clock_in', '50000000-0000-4000-8000-000000002502',
      '20000000-0000-4000-8000-0000000025a1', now() - interval '5 hours')$$,
  '22023', 'idempotency_key_reused', 'the key with another type is refused'
);

-- Live clocking goes on: the employee is not stuck.
select lives_ok(
  $$select public.rpc_clock('clock_in', '50000000-0000-4000-8000-000000002503', '20000000-0000-4000-8000-0000000025a1')$$,
  'the employee can clock in again right away'
);
reset role;

select results_eq(
  $$select (select count(*) from public.clock_events where idempotency_key = '50000000-0000-4000-8000-000000002502'),
      (select count(*) from public.correction_requests where idempotency_key = '50000000-0000-4000-8000-000000002502')$$,
  $$values (1::bigint, 1::bigint)$$,
  'after the replay still one event and one request'
);
select results_eq(
  $$select metadata ->> 'offline_reason', (metadata ->> 'skew_seconds')::bigint >= 5 * 3600
    from public.audit_log where entity_id = (select event_id from r where label = 'out')$$,
  $$values ('offline_skew'::text, true)$$,
  'the event is audited with its reason and the real sync delay'
);
select results_eq(
  $$select metadata ->> 'kind', metadata ->> 'offline_reason', (metadata ->> 'target_count')::int
    from public.audit_log
    where entity_id = (select correction_id from r where label = 'out') and action = 'correction_request.created'$$,
  $$values ('adjust'::text, 'offline_skew'::text, 1)$$,
  'the request is audited as an offline adjust'
);
select ok(
  not exists (
    select 1 from public.audit_log
    where organization_id = '10000000-0000-4000-8000-00000000250a' and metadata::text like '%Offline geregistreerd%'
  ),
  'the reason text never enters audit metadata'
);

-- The owner approves: a superseding correction at the captured time.
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002501', '1 minute');
select is(
  (select status from public.rpc_decide_correction((select correction_id from r where label = 'out'), 'approved')),
  'approved', 'the owner approves the adjust'
);
select results_eq(
  $$select type, source, occurred_at from public.clock_events
    where supersedes_event_id = (select event_id from r where label = 'out')$$,
  $$values ('clock_out'::text, 'correction'::text, now() - interval '5 hours')$$,
  'the approved clock-out now stands at the device time, by a correction event'
);
select pg_temp.login('00000000-0000-4000-8000-000000002502');
select pg_temp.sync('out after', 'clock_out', '50000000-0000-4000-8000-000000002502', now() - interval '5 hours');
select results_eq(
  $$select outcome, event_id, correction_id, reason from r where label = 'out after'$$,
  $$select outcome, event_id, correction_id, reason from r where label = 'out'$$,
  'a replay after approval still returns the same event and request'
);

-- u3: late but not valid, and outside the window: an add request as before ----------------------

select pg_temp.login('00000000-0000-4000-8000-000000002503');
select pg_temp.sync('late invalid', 'clock_out', '50000000-0000-4000-8000-000000002511', now() - interval '5 hours');
select results_eq(
  $$select outcome, event_id, reason from r where label = 'late invalid'$$,
  $$values ('correction_requested'::text, null::uuid, 'offline_skew'::text)$$,
  'a late clock-out without an open shift is still a request, nothing recorded'
);
select is(
  (select kind from public.correction_requests where id = (select correction_id from r where label = 'late invalid')),
  'add', 'that request is an add'
);
select pg_temp.sync('invalid', 'break_end', '50000000-0000-4000-8000-000000002512', now() - interval '10 minutes');
select results_eq(
  $$select outcome, event_id, reason from r where label = 'invalid'$$,
  $$values ('correction_requested'::text, null::uuid, 'invalid_transition'::text)$$,
  'an invalid transition in time still gives an add request'
);
select pg_temp.sync('old', 'clock_in', '50000000-0000-4000-8000-000000002513', now() - interval '73 hours');
select results_eq(
  $$select outcome, event_id, reason from r where label = 'old'$$,
  $$values ('correction_requested'::text, null::uuid, 'outside_window'::text)$$,
  'older than 72 hours: an add request (outside_window), as before'
);
select is_empty(
  $$select 1 from public.clock_events where employee_id = '40000000-0000-4000-8000-000000002503'$$,
  'no event was recorded for u3'
);

-- u4: in time is recorded at the captured time; the pending cap still applies ------------------

select pg_temp.login('00000000-0000-4000-8000-000000002504');
select pg_temp.sync('in time', 'clock_in', '50000000-0000-4000-8000-000000002521', now() - interval '3 hours');
select results_eq(
  $$select r.outcome, r.correction_id, r.reason, event.occurred_at, event.client_captured_at
    from r join public.clock_events as event on event.id = r.event_id where r.label = 'in time'$$,
  $$values ('recorded'::text, null::uuid, null::text, now() - interval '3 hours', now() - interval '3 hours')$$,
  'within the skew setting: recorded at the captured time, no request'
);
reset role;

insert into public.correction_requests (organization_id, employee_id, requested_by, kind, proposed, reason)
select '10000000-0000-4000-8000-00000000250a', '40000000-0000-4000-8000-000000002504',
  '00000000-0000-4000-8000-000000002504', 'add',
  jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
    'type', 'clock_out', 'occurred_at', now() - n * interval '1 day',
    'site_id', '20000000-0000-4000-8000-0000000025a1'))),
  'Vergeten'
from generate_series(1, 20) as n;

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002504');
select pg_temp.sync('cap', 'break_end', '50000000-0000-4000-8000-000000002522', now() - interval '1 hour');
select results_eq(
  $$select outcome, reason from r where label = 'cap'$$,
  $$values ('rejected'::text, 'too_many_pending'::text)$$,
  'with 20 pending requests an add-bound event is rejected, as before'
);
reset role;

-- The constraints allow exactly the offline adjust ---------------------------------------------

select throws_ok(
  $$insert into public.correction_requests (organization_id, employee_id, requested_by, kind, target_event_ids,
      proposed, reason, offline, idempotency_key, offline_reason)
    values ('10000000-0000-4000-8000-00000000250a', '40000000-0000-4000-8000-000000002504',
      '00000000-0000-4000-8000-000000002504', 'adjust', array[gen_random_uuid()], '{}', 'x', true,
      gen_random_uuid(), 'invalid_transition')$$,
  '23514', null, 'an offline adjust needs reason offline_skew'
);
select throws_ok(
  $$insert into public.correction_requests (organization_id, employee_id, requested_by, kind, target_event_ids,
      proposed, reason, offline, idempotency_key, offline_reason)
    values ('10000000-0000-4000-8000-00000000250a', '40000000-0000-4000-8000-000000002504',
      '00000000-0000-4000-8000-000000002504', 'adjust', array[gen_random_uuid(), gen_random_uuid()], '{}', 'x', true,
      gen_random_uuid(), 'offline_skew')$$,
  '23514', null, 'an offline adjust has exactly one target'
);
select throws_ok(
  $$insert into public.correction_requests (organization_id, employee_id, requested_by, kind, target_event_ids,
      proposed, reason, offline, idempotency_key, offline_reason)
    values ('10000000-0000-4000-8000-00000000250a', '40000000-0000-4000-8000-000000002504',
      '00000000-0000-4000-8000-000000002504', 'remove', array[gen_random_uuid()], '{}', 'x', true,
      gen_random_uuid(), 'offline_skew')$$,
  '23514', null, 'an offline request is never a remove'
);
select throws_ok(
  $$insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, client_captured_at, source,
      actor_user_id, idempotency_key, prev_hash, hash, offline)
    values ('10000000-0000-4000-8000-00000000250a', '20000000-0000-4000-8000-0000000025a1',
      '40000000-0000-4000-8000-000000002504', 'clock_out', now(), now() - interval '73 hours', 'app',
      '00000000-0000-4000-8000-000000002504', gen_random_uuid(), '\x00', '\x00', true)$$,
  '22023', 'offline_time_out_of_range', 'a late offline row still needs a captured time within 72 hours'
);
select throws_ok(
  $$insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, client_captured_at, source,
      actor_user_id, idempotency_key, prev_hash, hash, offline)
    values ('10000000-0000-4000-8000-00000000250a', '20000000-0000-4000-8000-0000000025a1',
      '40000000-0000-4000-8000-000000002504', 'clock_out', now(), now() - interval '5 hours', 'kiosk',
      '00000000-0000-4000-8000-000000002504', gen_random_uuid(), '\x00', '\x00', true)$$,
  '22023', 'offline_time_out_of_range', 'a late offline row is still an app row'
);

-- Cross-tenant: the owner of org B sees and decides nothing of org A ---------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002505', '1 minute');
select is_empty(
  $$select 1 from public.correction_requests where organization_id = '10000000-0000-4000-8000-00000000250a'$$,
  'another org''s owner sees none of its requests'
);
select is_empty(
  $$select 1 from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000250a'$$,
  'another org''s owner sees none of its events'
);
select throws_ok(
  $$select public.rpc_decide_correction((select correction_id from r where label = 'late invalid'), 'approved')$$,
  '42501', 'not_authorized', 'another org''s owner cannot decide its requests'
);
select throws_ok(
  $$select * from public.rpc_clock_offline('clock_out', gen_random_uuid(), '20000000-0000-4000-8000-0000000025a1',
      now() - interval '5 hours')$$,
  '42501', 'not_authorized', 'another org''s owner cannot sync at its site'
);
reset role;

-- Chains ---------------------------------------------------------------------------------------------

select is(private.verify_clock_chain('10000000-0000-4000-8000-00000000250a'), null, 'the clock chain verifies');
select is(private.verify_audit_chain('10000000-0000-4000-8000-00000000250a'), null, 'the audit chain verifies');

select * from finish();
rollback;
