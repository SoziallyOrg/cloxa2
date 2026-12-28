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

select plan(12);

-- Fixtures (rolled back). One organization, one site, four employees with one job each:
-- u1 a phone 3 minutes ahead; u2 one 6 minutes ahead; u3 a live call that completes after
-- the offline sync asked the manager; u4 one that completes after the sync recorded it.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000281' || n)::uuid, 'late-clock-answers-u' || n || '@example.test'
from generate_series(1, 4) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000281a', 'Late answers org');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000028a1', '10000000-0000-4000-8000-00000000281a', 'Site A1');

insert into public.memberships (organization_id, user_id, role, status)
select '10000000-0000-4000-8000-00000000281a', ('00000000-0000-4000-8000-00000000281' || n)::uuid, 'employee', 'active'
from generate_series(1, 4) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-00000000281' || n)::uuid, '10000000-0000-4000-8000-00000000281a',
  ('00000000-0000-4000-8000-00000000281' || n)::uuid, 'Late answers employee ' || n
from generate_series(1, 4) as n;

insert into public.site_assignments (organization_id, site_id, employee_id)
select '10000000-0000-4000-8000-00000000281a', '20000000-0000-4000-8000-0000000028a1',
  ('40000000-0000-4000-8000-00000000281' || n)::uuid
from generate_series(1, 4) as n;

create temporary table r (label text, outcome text, event_id uuid, correction_id uuid, reason text) on commit drop;
grant select, insert on r to authenticated;

create function pg_temp.sync(p_label text, p_type text, p_key text, p_captured timestamptz)
returns void
language sql
as $$
  insert into r
  select p_label, result.*
  from public.rpc_clock_offline(p_type, p_key::uuid, '20000000-0000-4000-8000-0000000028a1', p_captured) as result;
$$;

-- A phone clock that runs a little ahead ------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002811');
select pg_temp.sync('ahead', 'clock_in', '50000000-0000-4000-8000-000000002811', clock_timestamp() + interval '3 minutes');
select results_eq(
  $$select outcome, event_id is not null, correction_id, reason from r where label = 'ahead'$$,
  $$values ('recorded'::text, true, null::uuid, null::text)$$,
  'a press from a phone 3 minutes ahead is recorded'
);
select ok(
  (select occurred_at <= clock_timestamp() and occurred_at > clock_timestamp() - interval '1 minute' and offline
   from public.clock_events where id = (select event_id from r where label = 'ahead')),
  'at the server time, not at the time of the phone'
);
select pg_temp.sync('ahead next', 'break_start', '50000000-0000-4000-8000-000000002812', clock_timestamp() + interval '3 minutes');
select results_eq(
  $$select outcome, reason from r where label = 'ahead next'$$,
  $$values ('recorded'::text, null::text)$$,
  'the next press of that phone in the same queue is recorded after it'
);
select pg_temp.sync('ahead again', 'clock_in', '50000000-0000-4000-8000-000000002811', clock_timestamp() + interval '3 minutes');
select results_eq(
  $$select outcome, event_id from r where label = 'ahead again'$$,
  $$select outcome, event_id from r where label = 'ahead'$$,
  'sending it again returns the same event'
);

select pg_temp.login('00000000-0000-4000-8000-000000002812');
select pg_temp.sync('far ahead', 'clock_in', '50000000-0000-4000-8000-000000002821', clock_timestamp() + interval '6 minutes');
select results_eq(
  $$select outcome, event_id, reason from r where label = 'far ahead'$$,
  $$values ('rejected'::text, null::uuid, 'captured_in_future'::text)$$,
  'more than 5 minutes ahead is still refused'
);
reset role;

select ok(
  (select (metadata ->> 'device_ahead_seconds')::bigint between 170 and 180
   from public.audit_log where entity_id = (select event_id from r where label = 'ahead')),
  'the audit log says how far ahead the phone was'
);

-- A live call that completes after the phone gave up on it ----------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002813');
select pg_temp.sync('asked', 'clock_out', '50000000-0000-4000-8000-000000002831', clock_timestamp() - interval '20 seconds');
select results_eq(
  $$select outcome, reason from r where label = 'asked'$$,
  $$values ('correction_requested'::text, 'invalid_transition'::text)$$,
  'setup: the sync of the press became a request to the manager'
);
select lives_ok(
  $$select public.rpc_clock('clock_in', '50000000-0000-4000-8000-000000002832', '20000000-0000-4000-8000-0000000028a1')$$,
  'setup: meanwhile the same action would fit'
);
select throws_ok(
  $$select public.rpc_clock('clock_out', '50000000-0000-4000-8000-000000002831', '20000000-0000-4000-8000-0000000028a1')$$,
  '22023', 'idempotency_key_reused', 'the late live call is not recorded next to the request'
);

select pg_temp.login('00000000-0000-4000-8000-000000002814');
select pg_temp.sync('synced', 'clock_in', '50000000-0000-4000-8000-000000002841', clock_timestamp() - interval '20 seconds');
select is(
  (select event.id from public.rpc_clock('clock_in', '50000000-0000-4000-8000-000000002841', '20000000-0000-4000-8000-0000000028a1') as event),
  (select event_id from r where label = 'synced'),
  'after a recorded sync the late live call returns that event'
);
reset role;

select is(
  (select count(*) from public.clock_events where idempotency_key in (
    '50000000-0000-4000-8000-000000002831', '50000000-0000-4000-8000-000000002841')),
  1::bigint, 'one press, one fact'
);
select ok(
  (select occurred_at < server_at - interval '19 seconds' from public.clock_events
   where idempotency_key = '50000000-0000-4000-8000-000000002841'),
  'and it keeps the time of the press'
);

select * from finish();
rollback;
