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

select plan(42);

-- Fixtures (rolled back). Org A: owner u1, admin u2, manager u3, employee u4,
-- site A1 with two kiosk-only employees (Eva, Tom). Org B: owner u5, site B1.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000270' || n)::uuid, 'kioskadmin-u' || n || '@example.test'
from generate_series(1, 5) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000270a', 'Kiosk Admin Org A'),
  ('10000000-0000-4000-8000-00000000270b', 'Kiosk Admin Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000027a1', '10000000-0000-4000-8000-00000000270a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000027b1', '10000000-0000-4000-8000-00000000270b', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-00000000270' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000270b' else '10000000-0000-4000-8000-00000000270a' end::uuid,
  ('00000000-0000-4000-8000-00000000270' || n)::uuid,
  (array['owner', 'admin', 'manager', 'employee', 'owner'])[n],
  'active'
from generate_series(1, 5) as n;

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000002701', '10000000-0000-4000-8000-00000000270a', '00000000-0000-4000-8000-000000002701', 'Olga Owner'),
  ('40000000-0000-4000-8000-000000002702', '10000000-0000-4000-8000-00000000270a', '00000000-0000-4000-8000-000000002702', 'Ada Admin'),
  ('40000000-0000-4000-8000-000000002703', '10000000-0000-4000-8000-00000000270a', '00000000-0000-4000-8000-000000002703', 'Mo Manager'),
  ('40000000-0000-4000-8000-000000002704', '10000000-0000-4000-8000-00000000270a', '00000000-0000-4000-8000-000000002704', 'Emma Employee'),
  ('40000000-0000-4000-8000-000000002705', '10000000-0000-4000-8000-00000000270b', '00000000-0000-4000-8000-000000002705', 'Bea Owner'),
  ('40000000-0000-4000-8000-000000002791', '10000000-0000-4000-8000-00000000270a', null, 'Eva Een'),
  ('40000000-0000-4000-8000-000000002792', '10000000-0000-4000-8000-00000000270a', null, 'Tom Twee');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000270a', '20000000-0000-4000-8000-0000000027a1', '40000000-0000-4000-8000-000000002791', null),
  ('10000000-0000-4000-8000-00000000270a', '20000000-0000-4000-8000-0000000027a1', '40000000-0000-4000-8000-000000002792', null),
  ('10000000-0000-4000-8000-00000000270b', '20000000-0000-4000-8000-0000000027b1', '40000000-0000-4000-8000-000000002705', null);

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

-- Two paired kiosks and two PINs ---------------------------------------------------------------

select ok(
  has_function_privilege('authenticated', 'public.rpc_kiosk_unpause(uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.rpc_kiosk_unpause(uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.kiosk_unpause(uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'private.kiosk_unpause(uuid)', 'EXECUTE'),
  'only authenticated executes rpc_kiosk_unpause, and nobody the private function'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002701', '1 minute');
with created as (
  select * from public.rpc_kiosk_create('20000000-0000-4000-8000-0000000027a1', 'Ingang')
)
insert into k
select 'deviceA', device_id::text from created
union all
select 'codeA', pairing_code from created;

select pg_temp.login('00000000-0000-4000-8000-000000002705', '1 minute');
with created as (
  select * from public.rpc_kiosk_create('20000000-0000-4000-8000-0000000027b1', 'Balie B')
)
insert into k
select 'deviceB', device_id::text from created
union all
select 'codeB', pairing_code from created;

select pg_temp.as_anon();
insert into k select 'secretA', device_secret from public.rpc_kiosk_pair(pg_temp.v('codeA'));
insert into k select 'secretB', device_secret from public.rpc_kiosk_pair(pg_temp.v('codeB'));
select ok(
  pg_temp.v('secretA') ~ '^[0-9a-f]{64}$' and pg_temp.v('secretB') ~ '^[0-9a-f]{64}$',
  'both kiosks are paired'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002702', '1 minute');
select lives_ok(
  $$select public.rpc_set_employee_pin('40000000-0000-4000-8000-000000002791', '2580')$$,
  'the admin sets the PIN of Eva'
);
select lives_ok(
  $$select public.rpc_set_employee_pin('40000000-0000-4000-8000-000000002792', '3690')$$,
  'the admin sets the PIN of Tom'
);

-- A paused device -----------------------------------------------------------------------------

reset role;
insert into private.kiosk_attempts (kind, device_id, employee_id)
select 'pin_failure', pg_temp.v('deviceA')::uuid, gen_random_uuid()
from generate_series(1, 29);
select pg_temp.as_anon();
select results_eq(
  $$select ok, error_code, retry_after from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002792', '1111')$$,
  $$values (false, 'device_paused'::text, 900)$$,
  'the 30th failure pauses the device'
);
select throws_ok(
  $$select * from public.rpc_kiosk_roster(pg_temp.v('secretA'))$$,
  'P0001', 'device_paused', 'a paused device shows no roster'
);

-- Who may lift the pause: owner and admin with fresh MFA only ---------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002703', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  '42501', 'not_authorized', 'a manager with fresh MFA cannot lift a pause'
);
select pg_temp.login('00000000-0000-4000-8000-000000002704', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  '42501', 'not_authorized', 'an employee cannot lift a pause'
);
select pg_temp.login('00000000-0000-4000-8000-000000002702');
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  '42501', 'not_authorized', 'an admin without fresh MFA cannot lift a pause'
);
select pg_temp.login('00000000-0000-4000-8000-000000002705', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  '42501', 'not_authorized', 'owner B cannot lift the pause of a kiosk of org A'
);
select pg_temp.login('00000000-0000-4000-8000-000000002701', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_unpause(gen_random_uuid())$$,
  '42501', 'not_authorized', 'an unknown kiosk looks like a foreign one'
);
select pg_temp.as_anon();
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  '42501', null, 'the kiosk itself (anon) cannot lift its own pause'
);
reset role;
select ok(
  (select paused_until > now() from public.kiosk_devices where id = pg_temp.v('deviceA')::uuid)
    and (select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceA')::uuid) = 30,
  'every refused call left the pause and the failures as they were'
);

-- The owner lifts it ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002701', '1 minute');
select lives_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  'the owner lifts the pause'
);
reset role;
select results_eq(
  $$select paused_until is null, (select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceA')::uuid)
    from public.kiosk_devices where id = pg_temp.v('deviceA')::uuid$$,
  $$values (true, 0::bigint)$$,
  'the pause is gone and the recent failures are cleared'
);
select results_eq(
  $$select actor_user_id, metadata from public.audit_log
    where action = 'kiosk.device_unpaused' and entity_id = pg_temp.v('deviceA')::uuid$$,
  $$values ('00000000-0000-4000-8000-000000002701'::uuid,
    jsonb_build_object('site_id', '20000000-0000-4000-8000-0000000027a1', 'cleared_failures', 30))$$,
  'lifting the pause is audited with the actor, and without any PIN or employee'
);
select pg_temp.as_anon();
select is(
  (select count(*) from public.rpc_kiosk_roster(pg_temp.v('secretA'))),
  2::bigint, 'the tablet shows its roster again'
);

-- An admin may do it too, and only that device's recent rows go ------------------------------

reset role;
update public.kiosk_devices set paused_until = now() + interval '15 minutes'
where id = pg_temp.v('deviceA')::uuid;
insert into private.kiosk_attempts (kind, device_id, employee_id)
select 'pin_failure', pg_temp.v('deviceA')::uuid, gen_random_uuid() from generate_series(1, 3);
insert into private.kiosk_attempts (kind, device_id, employee_id)
select 'pin_failure', pg_temp.v('deviceB')::uuid, '40000000-0000-4000-8000-000000002705';
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002702', '1 minute');
select lives_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  'an admin lifts the pause'
);
reset role;
select results_eq(
  $$select (select paused_until is null from public.kiosk_devices where id = pg_temp.v('deviceA')::uuid),
    (select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceA')::uuid),
    (select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceB')::uuid)$$,
  $$values (true, 0::bigint, 1::bigint)$$,
  'the failures of another kiosk are untouched'
);

-- One more typo does not pause it again ----------------------------------------------------------

select pg_temp.as_anon();
select results_eq(
  $$select ok, error_code, tries_left from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002792', '1111')$$,
  $$values (false, 'pin_invalid'::text, 4)$$,
  'one wrong PIN after the unpause is just a wrong PIN'
);
reset role;
select ok(
  (select paused_until is null from public.kiosk_devices where id = pg_temp.v('deviceA')::uuid),
  'and the device stays unpaused'
);

-- Nothing to lift on a kiosk that is not paused
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002701', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  '22023', 'not_paused', 'a kiosk that is not paused is refused'
);
reset role;
select is(
  (select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceA')::uuid),
  1::bigint, 'and the refused call cleared no failures (no audit row either: see the count below)'
);

-- A correct PIN forgives earlier typos of that person only -----------------------------------------

select pg_temp.as_anon();
select results_eq(
  $$select error_code, tries_left from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002791', '9999')$$,
  $$values ('pin_invalid'::text, 4)$$, 'Eva types a wrong PIN once'
);
select results_eq(
  $$select error_code, tries_left from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002792', '1112')$$,
  $$values ('pin_invalid'::text, 3)$$, 'Tom: second wrong PIN'
);
select results_eq(
  $$select error_code, tries_left from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002792', '1113')$$,
  $$values ('pin_invalid'::text, 2)$$, 'Tom: third wrong PIN'
);
select results_eq(
  $$select error_code, tries_left from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002792', '1114')$$,
  $$values ('pin_invalid'::text, 1)$$, 'Tom: fourth wrong PIN'
);
select results_eq(
  $$select ok, state from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002792', '3690')$$,
  $$values (true, 'off'::text)$$, 'Tom then types his right PIN'
);
reset role;
select results_eq(
  $$select
    (select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceA')::uuid
      and employee_id = '40000000-0000-4000-8000-000000002792'),
    (select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceA')::uuid
      and employee_id = '40000000-0000-4000-8000-000000002791')$$,
  $$values (0::bigint, 1::bigint)$$,
  'the right PIN deleted only Tom''s failures, on this device'
);
select results_eq(
  $$select count(*) from private.kiosk_attempts where device_id = pg_temp.v('deviceB')::uuid$$,
  $$values (1::bigint)$$, 'and nothing of another kiosk'
);
select pg_temp.as_anon();
select results_eq(
  $$select error_code, tries_left from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000002792', '1115')$$,
  $$values ('pin_invalid'::text, 4)$$, 'on a later visit Tom starts again with 5 tries'
);

-- Cross-tenant: each owner lifts only the pauses of their own kiosks -----------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002701', '1 minute');
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceB')::uuid)$$,
  '42501', 'not_authorized', 'owner A cannot lift the pause of a kiosk of org B'
);
reset role;
update public.kiosk_devices set paused_until = now() + interval '15 minutes'
where id = pg_temp.v('deviceB')::uuid;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002705', '1 minute');
select lives_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceB')::uuid)$$,
  'owner B lifts the pause of their own kiosk'
);
reset role;
select is(
  (select count(*) from public.audit_log where action = 'kiosk.device_unpaused'
    and organization_id = '10000000-0000-4000-8000-00000000270a'),
  2::bigint, 'org A has the two audited unpauses of its own kiosk, and nothing of org B''s'
);

-- An inactive site ---------------------------------------------------------------------------------------

update public.sites set active = false where id = '20000000-0000-4000-8000-0000000027a1';
select pg_temp.as_anon();
select throws_ok(
  $$select * from public.rpc_kiosk_roster(pg_temp.v('secretA'))$$,
  'P0001', 'site_inactive', 'the roster of an inactive site says so instead of being empty'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002701', '1 minute');
select throws_ok(
  $$select * from public.rpc_kiosk_new_pairing_code(pg_temp.v('deviceA')::uuid)$$,
  '22023', 'site_inactive', 'an inactive site gets no new pairing code'
);
reset role;
update public.sites set active = true where id = '20000000-0000-4000-8000-0000000027a1';
select pg_temp.as_anon();
select is(
  (select count(*) from public.rpc_kiosk_roster(pg_temp.v('secretA'))),
  2::bigint, 'after reactivation the roster is back'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002701', '1 minute');
select lives_ok(
  $$select * from public.rpc_kiosk_new_pairing_code(pg_temp.v('deviceA')::uuid)$$,
  'and a new pairing code works again'
);

-- A revoked kiosk -------------------------------------------------------------------------------------------

select lives_ok($$select public.rpc_kiosk_revoke(pg_temp.v('deviceA')::uuid)$$, 'the owner revokes the kiosk');
select throws_ok(
  $$select public.rpc_kiosk_unpause(pg_temp.v('deviceA')::uuid)$$,
  '22023', 'device_revoked', 'a revoked kiosk has no pause to lift'
);

-- Integrity ------------------------------------------------------------------------------------------------

reset role;
select is(private.verify_audit_chain('10000000-0000-4000-8000-00000000270a'), null::uuid, 'org A''s audit chain verifies');
select is(private.verify_audit_chain('10000000-0000-4000-8000-00000000270b'), null::uuid, 'org B''s audit chain verifies');

select * from finish();
rollback;
