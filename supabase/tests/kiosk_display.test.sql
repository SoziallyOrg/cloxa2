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

select plan(45);

-- Fixtures (rolled back). Org A: owner u1, admin u2, manager u3, employee u4, site A1
-- with two kiosk-only employees (Eva, Tom) and site A2 with one (Ada). Org B: owner u5,
-- site B1. Events in the past are written as corrections: only those keep their time.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000280' || n)::uuid, 'kioskshow-u' || n || '@example.test'
from generate_series(1, 5) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000280a', 'Kiosk Show Org A'),
  ('10000000-0000-4000-8000-00000000280b', 'Kiosk Show Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000028a1', '10000000-0000-4000-8000-00000000280a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000028a2', '10000000-0000-4000-8000-00000000280a', 'Site A2'),
  ('20000000-0000-4000-8000-0000000028b1', '10000000-0000-4000-8000-00000000280b', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-00000000280' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000280b' else '10000000-0000-4000-8000-00000000280a' end::uuid,
  ('00000000-0000-4000-8000-00000000280' || n)::uuid,
  (array['owner', 'admin', 'manager', 'employee', 'owner'])[n],
  'active'
from generate_series(1, 5) as n;

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000002891', '10000000-0000-4000-8000-00000000280a', null, 'Eva Een'),
  ('40000000-0000-4000-8000-000000002892', '10000000-0000-4000-8000-00000000280a', null, 'Tom Twee'),
  ('40000000-0000-4000-8000-000000002893', '10000000-0000-4000-8000-00000000280a', null, 'Ada Anders'),
  ('40000000-0000-4000-8000-000000002894', '10000000-0000-4000-8000-00000000280a', '00000000-0000-4000-8000-000000002804', 'Emma Employee'),
  ('40000000-0000-4000-8000-000000002895', '10000000-0000-4000-8000-00000000280b', '00000000-0000-4000-8000-000000002805', 'Bea Owner');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000280a', '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002891', null),
  ('10000000-0000-4000-8000-00000000280a', '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002892', null),
  ('10000000-0000-4000-8000-00000000280a', '20000000-0000-4000-8000-0000000028a2', '40000000-0000-4000-8000-000000002893', null),
  ('10000000-0000-4000-8000-00000000280a', '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002894', null),
  ('10000000-0000-4000-8000-00000000280b', '20000000-0000-4000-8000-0000000028b1', '40000000-0000-4000-8000-000000002895', null);

create temporary table k (label text primary key, value text) on commit drop;
grant select, insert, update on k to anon, authenticated;

create function pg_temp.v(p_label text) returns text language sql as $$
  select value from k where label = p_label;
$$;

create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end;
$$;

-- One person on the start screen of tablet A.
create function pg_temp.person(p_name text) returns jsonb language sql as $$
  select person
  from jsonb_array_elements(public.rpc_kiosk_board(pg_temp.v('secretA')) -> 'people') as person
  where person ->> 'display_name' = p_name;
$$;

-- Grants ----------------------------------------------------------------------------------------

select ok(
  has_function_privilege('anon', 'public.rpc_kiosk_board(text)', 'EXECUTE')
    and has_function_privilege('anon', 'public.rpc_kiosk_visit(text, uuid, text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.rpc_kiosk_set_display(uuid, text, boolean)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.rpc_kiosk_set_display(uuid, text, boolean)', 'EXECUTE'),
  'the tablet reads without a login; the setting needs one'
);
select is(
  (
    select count(*)
    from pg_catalog.pg_proc as p
    cross join unnest(array['anon', 'authenticated', 'service_role']) as api(role)
    where p.pronamespace = 'private'::regnamespace
      and p.proname in ('kiosk_board', 'kiosk_visit', 'kiosk_set_display', 'kiosk_events_since', 'kiosk_last_clock_in')
      and has_function_privilege(api.role, p.oid, 'EXECUTE')
  ),
  0::bigint, 'nobody calls the private functions'
);

-- Two paired tablets, two PINs --------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
with created as (
  select * from public.rpc_kiosk_create('20000000-0000-4000-8000-0000000028a1', 'Ingang')
)
insert into k
select 'deviceA', device_id::text from created
union all
select 'codeA', pairing_code from created;
select lives_ok(
  $$select public.rpc_set_employee_pin('40000000-0000-4000-8000-000000002892', '3690'),
           public.rpc_set_employee_pin('40000000-0000-4000-8000-000000002891', '2580'),
           public.rpc_set_employee_pin('40000000-0000-4000-8000-000000002893', '3691')$$,
  'Eva, Tom and Ada get a PIN'
);
select pg_temp.as_anon();
insert into k select 'secretA', device_secret from public.rpc_kiosk_pair(pg_temp.v('codeA'));

-- Eva: last month a shift, this morning until now a shift with a break. Tom: a shift left
-- open two days ago. Ada (other site): at work.
reset role;
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
select '10000000-0000-4000-8000-00000000280a', site_id::uuid, employee_id::uuid, type, at, 'correction', '00000000-0000-4000-8000-000000002801', gen_random_uuid()
from (values
  (1, '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002891', 'clock_in', now() - interval '30 days'),
  (2, '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002891', 'clock_out', now() - interval '30 days' + interval '4 hours'),
  (3, '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002891', 'clock_in', now() - interval '3 seconds'),
  (4, '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002891', 'break_start', now() - interval '2 seconds'),
  (5, '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002892', 'clock_in', now() - interval '2 days'),
  (6, '20000000-0000-4000-8000-0000000028a2', '40000000-0000-4000-8000-000000002893', 'clock_in', now() - interval '1 hour')
) as event (n, site_id, employee_id, type, at)
order by n;

-- The start screen: only what the setting allows ------------------------------------------------------

select pg_temp.as_anon();
select is(
  public.rpc_kiosk_board(pg_temp.v('secretA')) - 'people',
  '{"organization_name": "Kiosk Show Org A", "site_name": "Site A1", "roster_view": "names"}'::jsonb,
  'a new tablet says where it is and shows only the names'
);
select is(pg_temp.person('Eva Een') ->> 'state', null, 'not who is working or on a break');
reset role;
update public.kiosk_devices set roster_view = 'status' where id = pg_temp.v('deviceA')::uuid;
select pg_temp.as_anon();
select is(
  public.rpc_kiosk_board(pg_temp.v('secretA')) ->> 'roster_view',
  'status', 'until it is chosen'
);
select is(
  (select array_agg(person ->> 'display_name') from jsonb_array_elements(public.rpc_kiosk_board(pg_temp.v('secretA')) -> 'people') as person),
  array['Emma Employee', 'Eva Een', 'Tom Twee'], 'only the people of this site, by name'
);
select is(pg_temp.person('Eva Een') ->> 'state', 'on_break', 'Eva is on a break');
select is(pg_temp.person('Tom Twee') ->> 'state', 'working', 'Tom is working');
select is(
  (select count(*) from jsonb_array_elements(public.rpc_kiosk_board(pg_temp.v('secretA')) -> 'people') as person where person ->> 'events' is not null),
  0::bigint, 'the status view holds no times at all'
);
select is(
  (pg_temp.person('Eva Een') ->> 'has_pin') || (pg_temp.person('Emma Employee') ->> 'has_pin'),
  'truefalse', 'who has no PIN yet is known'
);
select throws_ok(
  $$select public.rpc_kiosk_board(repeat('0', 64))$$,
  '42501', 'device_unknown', 'an unknown secret gets nothing'
);
select throws_ok(
  $$select public.rpc_kiosk_board(null)$$,
  '42501', 'device_unknown', 'and neither does no secret'
);

-- Who may change it -----------------------------------------------------------------------------------------

select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true)$$,
  '42501', null, 'the tablet itself cannot change the setting'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002803', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true)$$,
  '42501', 'not_authorized', 'a manager cannot'
);
select pg_temp.login('00000000-0000-4000-8000-000000002804', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true)$$,
  '42501', 'not_authorized', 'an employee cannot'
);
select pg_temp.login('00000000-0000-4000-8000-000000002802');
select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true)$$,
  '42501', 'not_authorized', 'an admin without fresh MFA cannot'
);
select pg_temp.login('00000000-0000-4000-8000-000000002805', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true)$$,
  '42501', 'not_authorized', 'the owner of another organization cannot'
);
select is(
  (select count(*) from public.kiosk_devices where id = pg_temp.v('deviceA')::uuid),
  0::bigint, 'nor see the tablet or its setting'
);
select pg_temp.login('00000000-0000-4000-8000-000000002802', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_set_display(gen_random_uuid(), 'times', true)$$,
  '42501', 'not_authorized', 'an unknown tablet looks like a foreign one'
);
select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'everything', true)$$,
  '22023', 'invalid_request', 'an unknown view is refused'
);
select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', null)$$,
  '22023', 'invalid_request', 'and so is half a setting'
);
select lives_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true),
           public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true)$$,
  'an admin with fresh MFA turns the times on, twice'
);
select results_eq(
  $$select roster_view, show_own_hours from public.kiosk_devices where id = pg_temp.v('deviceA')::uuid$$,
  $$values ('times'::text, true)$$, 'and reads it back'
);
select results_eq(
  $$select metadata ->> 'roster_view', metadata ->> 'show_own_hours' from public.audit_log
    where action = 'kiosk.display_changed' and entity_id = pg_temp.v('deviceA')::uuid$$,
  $$values ('times'::text, 'true'::text)$$, 'the log has the one real change'
);

-- With times ----------------------------------------------------------------------------------------------------

select pg_temp.as_anon();
select is(
  (select array_agg(event ->> 'type') from jsonb_array_elements(pg_temp.person('Eva Een') -> 'events') as event
    where (event ->> 'at')::timestamptz > now() - interval '1 minute'),
  array['clock_in', 'break_start'], 'Eva''s shift of now is there, in order'
);
select is(
  (select count(*) from jsonb_array_elements(pg_temp.person('Eva Een') -> 'events') as event
    where (event ->> 'at')::timestamptz < now() - interval '2 days'),
  0::bigint, 'last month is not'
);
select is(
  (select count(*) from jsonb_array_elements(pg_temp.person('Eva Een') -> 'events') as event where event ? 'corrected'),
  0::bigint, 'nor whether something was corrected'
);
select is(
  (pg_temp.person('Tom Twee') ->> 'state') || coalesce(pg_temp.person('Tom Twee') ->> 'events', ' without times'),
  'working without times', 'a clock left running for two days gives no times away'
);

-- After the PIN ---------------------------------------------------------------------------------------------------

select results_eq(
  $$select ok, error_code, tries_left, state, record from public.rpc_kiosk_visit(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002891', '1397')$$,
  $$values (false, 'pin_invalid'::text, 4, null::text, null::jsonb)$$,
  'a wrong PIN gets nothing and counts'
);
select results_eq(
  $$select ok, error_code, record from public.rpc_kiosk_visit(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002893', '3691')$$,
  $$values (false, 'pin_invalid'::text, null::jsonb)$$,
  'the right PIN of someone from another site gets nothing here'
);
select results_eq(
  $$select ok, state, jsonb_typeof(record -> 'week_start'), jsonb_array_length(record -> 'events')
    from public.rpc_kiosk_visit(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002891', '2580')$$,
  $$values (true, 'on_break'::text, 'string'::text, 2)$$,
  'the right PIN gets that person''s own recent events'
);
select is(
  (select array_agg(event ->> 'type' order by event ->> 'at')
    from public.rpc_kiosk_visit(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002892', '3690') as visit,
      jsonb_array_elements(visit.record -> 'events') as event),
  array['clock_in'], 'the person who forgot to stop gets the start of it'
);

-- Tom's clock_in of two days ago becomes one of ten days ago, stopped only now.
reset role;
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key, supersedes_event_id)
select organization_id, site_id, employee_id, 'clock_in', now() - interval '10 days', 'correction', actor_user_id, gen_random_uuid(), id
from public.clock_events where employee_id = '40000000-0000-4000-8000-000000002892';
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
values ('10000000-0000-4000-8000-00000000280a', '20000000-0000-4000-8000-0000000028a1', '40000000-0000-4000-8000-000000002892',
  'clock_out', now(), 'correction', '00000000-0000-4000-8000-000000002801', gen_random_uuid());
select pg_temp.as_anon();
select is(
  (select array_agg(event ->> 'type' order by event ->> 'at')
    from public.rpc_kiosk_visit(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002892', '3690') as visit,
      jsonb_array_elements(visit.record -> 'events') as event),
  array['clock_in', 'clock_out'], 'a stop that came ten days late keeps its start'
);

select results_eq(
  $$select ok, state from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002891', '2580')$$,
  $$values (true, 'on_break'::text)$$, 'the call of the previous release still works'
);

-- Names only, no own hours --------------------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select lives_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'names', false)$$,
  'the owner turns everything off'
);
select pg_temp.as_anon();
select is(
  (select count(*) from jsonb_array_elements(public.rpc_kiosk_board(pg_temp.v('secretA')) -> 'people') as person
    where person ->> 'state' is not null or person ->> 'events' is not null),
  0::bigint, 'then the names are all there is'
);
select results_eq(
  $$select ok, state, record from public.rpc_kiosk_visit(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002891', '2580')$$,
  $$values (true, 'on_break'::text, null::jsonb)$$, 'and the PIN gives the state without hours'
);

-- Who no longer belongs here ----------------------------------------------------------------------------

reset role;
update public.memberships set status = 'suspended' where user_id = '00000000-0000-4000-8000-000000002804';
update public.employees set active = false where id = '40000000-0000-4000-8000-000000002892';
select pg_temp.as_anon();
select is(
  (select array_agg(person ->> 'display_name') from jsonb_array_elements(public.rpc_kiosk_board(pg_temp.v('secretA')) -> 'people') as person),
  array['Eva Een'], 'a suspended member and an inactive employee are off the screen'
);
select results_eq(
  $$select ok, error_code, record from public.rpc_kiosk_visit(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002892', '3690')$$,
  $$values (false, 'pin_invalid'::text, null::jsonb)$$, 'and the right PIN no longer opens anything'
);

-- States of the tablet ---------------------------------------------------------------------------------------------------

reset role;
update public.sites set active = false where id = '20000000-0000-4000-8000-0000000028a1';
select pg_temp.as_anon();
select throws_ok(
  $$select public.rpc_kiosk_board(pg_temp.v('secretA'))$$,
  'P0001', 'site_inactive', 'an inactive site shows nobody'
);
reset role;
update public.sites set active = true where id = '20000000-0000-4000-8000-0000000028a1';
update public.kiosk_devices set paused_until = clock_timestamp() + interval '5 minutes' where id = pg_temp.v('deviceA')::uuid;
select pg_temp.as_anon();
select throws_ok(
  $$select public.rpc_kiosk_board(pg_temp.v('secretA'))$$,
  'P0001', 'device_paused', 'a paused tablet shows nobody'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select public.rpc_kiosk_revoke(pg_temp.v('deviceA')::uuid);
select throws_ok(
  $$select public.rpc_kiosk_set_display(pg_temp.v('deviceA')::uuid, 'times', true)$$,
  '22023', 'device_revoked', 'a revoked tablet has no setting to change'
);
select pg_temp.as_anon();
select throws_ok(
  $$select public.rpc_kiosk_board(pg_temp.v('secretA'))$$,
  '42501', 'device_unknown', 'and its secret is worth nothing'
);

reset role;
select is(private.verify_audit_chain('10000000-0000-4000-8000-00000000280a'), null::uuid, 'the audit chain verifies');

select * from finish();
rollback;
