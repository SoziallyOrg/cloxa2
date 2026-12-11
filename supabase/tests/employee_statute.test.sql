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

select plan(40);

-- Fixtures (rolled back). Org A: owner u1, admin u2, manager u3 (manages A1),
-- employee u4 (A1 and A2), employee u6 (A2 only), manager u7. Login-less staff
-- e8 (A1); e9 left, e10 anonymised, e11 inactive. Org B: owner u5 with site B1.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid, 'stat-u' || n || '@example.test'
from generate_series(1, 7) as n;

insert into public.organizations (id, name, timezone) values
  ('10000000-0000-4000-8000-00000000090a', 'Statute Org A', 'Europe/Brussels'),
  ('10000000-0000-4000-8000-00000000090b', 'Statute Org B', 'Europe/Brussels');

insert into public.sites (id, organization_id, name, active) values
  ('20000000-0000-4000-8000-0000000009a1', '10000000-0000-4000-8000-00000000090a', 'Site A1', true),
  ('20000000-0000-4000-8000-0000000009a2', '10000000-0000-4000-8000-00000000090a', 'Site A2', true),
  ('20000000-0000-4000-8000-0000000009b1', '10000000-0000-4000-8000-00000000090b', 'Site B1', true);

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000090b' else '10000000-0000-4000-8000-00000000090a' end::uuid,
  ('00000000-0000-4000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid,
  (array['owner', 'admin', 'manager', 'employee', 'owner', 'employee', 'manager'])[n],
  'active'
from generate_series(1, 7) as n;

insert into public.employees (id, organization_id, user_id, display_name, employee_code)
select ('40000000-0000-4000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000090b' else '10000000-0000-4000-8000-00000000090a' end::uuid,
  ('00000000-0000-4000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid,
  'Stat employee ' || n,
  'E-' || n
from generate_series(1, 7) as n;

insert into public.employees (id, organization_id, display_name, employee_code, active, left_at, anonymised_at) values
  ('40000000-0000-4000-8000-000000000908', '10000000-0000-4000-8000-00000000090a', 'Los Medewerker', 'L-8', true, null, null),
  ('40000000-0000-4000-8000-000000000909', '10000000-0000-4000-8000-00000000090a', 'Vertrokken', null, false, current_date - 1, null),
  ('40000000-0000-4000-8000-000000000910', '10000000-0000-4000-8000-00000000090a', 'Anoniem', null, false, current_date - 1, now()),
  ('40000000-0000-4000-8000-000000000911', '10000000-0000-4000-8000-00000000090a', 'Niet actief', null, false, null, null);

insert into public.site_assignments (organization_id, site_id, employee_id) values
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000901'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000902'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000903'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000904'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a2', '40000000-0000-4000-8000-000000000904'),
  ('10000000-0000-4000-8000-00000000090b', '20000000-0000-4000-8000-0000000009b1', '40000000-0000-4000-8000-000000000905'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a2', '40000000-0000-4000-8000-000000000906'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000907'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000908'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000909'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000910'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '40000000-0000-4000-8000-000000000911');

-- The manager u3 manages A1; u7 manages A2.
insert into public.site_assignments (organization_id, site_id, membership_id) values
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a1', '30000000-0000-4000-8000-000000000903'),
  ('10000000-0000-4000-8000-00000000090a', '20000000-0000-4000-8000-0000000009a2', '30000000-0000-4000-8000-000000000907');

create temporary table made (label text, id uuid) on commit drop;
grant select, insert on made to authenticated, service_role;

-- 1. Manager, in scope ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000903', '1 minute');

select lives_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'student')$$,
  'a manager changes the statute of staff without a login on a managed site'
);
select is(
  (select statute from public.employees where id = '40000000-0000-4000-8000-000000000908'),
  'student', 'the statute is stored on the whole record'
);
select lives_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'student')$$,
  'the same statute again is a no-op'
);
select lives_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000904', 'flexi')$$,
  'a manager changes the statute of an employee with a login in scope'
);

reset role;
select results_eq(
  $$select actor_user_id, metadata
    from public.audit_log
    where action = 'employee.statute_changed' and entity_id = '40000000-0000-4000-8000-000000000908'$$,
  $$values ('00000000-0000-4000-8000-000000000903'::uuid, '{"from": "other", "to": "student"}'::jsonb)$$,
  'one audit row by the actor with the old and the new statute (the no-op wrote none)'
);
select is(
  (select count(*) from public.audit_log where action = 'employee.statute_changed' and entity_id = '40000000-0000-4000-8000-000000000904'),
  1::bigint, 'the change of the employee with a login is audited too'
);

-- Module data is kept when the statute moves away from the module.
insert into public.employee_module_data (organization_id, employee_id, module, data, updated_by)
values ('10000000-0000-4000-8000-00000000090a', '40000000-0000-4000-8000-000000000904', 'flexi', '{}',
  '00000000-0000-4000-8000-000000000901');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000903', '1 minute');
select lives_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000904', 'bediende')$$,
  'the statute moves away from flexi'
);
reset role;
select is(
  (select count(*) from public.employee_module_data where employee_id = '40000000-0000-4000-8000-000000000904' and module = 'flexi'),
  1::bigint, 'the flexi module data is kept, not deleted'
);

-- 2. Manager, refused ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000903', '1 minute');

select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000906', 'student')$$,
  '42501', 'not_authorized', 'a manager cannot change the statute of someone outside their sites'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000902', 'student')$$,
  '42501', 'not_authorized', 'a manager cannot change an admin'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000907', 'student')$$,
  '42501', 'not_authorized', 'a manager cannot change another manager'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000901', 'student')$$,
  '42501', 'not_authorized', 'a manager cannot change an owner'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'wizard')$$,
  '22023', 'invalid_input', 'an unknown statute is refused'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', null)$$,
  '22023', 'invalid_input', 'a missing statute is refused'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000909', 'student')$$,
  '55000', 'employee_left', 'the statute of someone who left cannot change'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000910', 'student')$$,
  '22023', 'employee_anonymised', 'the statute of an anonymised person cannot change'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000911', 'student')$$,
  '22023', 'employee_inactive', 'the statute of an inactive person cannot change'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000905', 'student')$$,
  '42501', 'not_authorized', 'a manager cannot change someone in another organization'
);
select throws_ok(
  $$select public.rpc_set_employee_statute(gen_random_uuid(), 'student')$$,
  '42501', 'not_authorized', 'an unknown employee is not authorized, like one out of scope'
);

select pg_temp.login('00000000-0000-4000-8000-000000000903', '13 hours');
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'flexi')$$,
  '42501', 'not_authorized', 'stale MFA cannot change a statute'
);
select pg_temp.login('00000000-0000-4000-8000-000000000903');
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'flexi')$$,
  '42501', 'not_authorized', 'a session without a second factor cannot change a statute'
);

-- 3. Other callers ----------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000904', '1 minute');
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'flexi')$$,
  '42501', 'not_authorized', 'an employee cannot change a statute'
);
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000904', 'flexi')$$,
  '42501', 'not_authorized', 'an employee cannot change their own statute'
);

select pg_temp.login('00000000-0000-4000-8000-000000000905', '1 minute');
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'flexi')$$,
  '42501', 'not_authorized', 'the owner of org B cannot change a statute in org A'
);
select throws_ok(
  $$select private.set_employee_statute('40000000-0000-4000-8000-000000000908', 'flexi')$$,
  '42501', null, 'the private function is not executable by authenticated'
);

select pg_temp.login('00000000-0000-4000-8000-000000000902', '1 minute');
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000901', 'flexi')$$,
  '42501', 'not_authorized', 'only an owner changes an owner'
);
select lives_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000903', 'arbeider')$$,
  'an admin changes the statute of a manager'
);

select pg_temp.login('00000000-0000-4000-8000-000000000901', '1 minute');
select lives_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000901', 'bediende')$$,
  'an owner changes an owner'
);

reset role;
select is(
  (select statute from public.employees where id in ('40000000-0000-4000-8000-000000000905', '40000000-0000-4000-8000-000000000906') group by statute),
  'other', 'refused changes left the statutes as they were'
);

-- 4. rpc_create_staff and rpc_invite_member with a statute --------------------------------------

select is(
  (select count(*) from pg_catalog.pg_proc where proname = 'rpc_create_staff' and pronamespace = 'public'::regnamespace),
  1::bigint, 'one rpc_create_staff remains (the 4-argument one is dropped)'
);
select is(
  (select count(*) from pg_catalog.pg_proc where proname = 'create_staff' and pronamespace = 'private'::regnamespace),
  1::bigint, 'one private.create_staff remains'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000903', '1 minute');
insert into made select 'interim', public.rpc_create_staff(
  '10000000-0000-4000-8000-00000000090a', 'Interim Ina', null,
  array['20000000-0000-4000-8000-0000000009a1']::uuid[], 'interim');
insert into made select 'default', public.rpc_create_staff(
  '10000000-0000-4000-8000-00000000090a', 'Gewone Gert', null,
  array['20000000-0000-4000-8000-0000000009a1']::uuid[]);
select is(
  (select statute from public.employees where id = (select id from made where label = 'interim')),
  'interim', 'staff is created with the chosen statute'
);
select is(
  (select statute from public.employees where id = (select id from made where label = 'default')),
  'other', 'staff created without a statute gets the default'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000090a', 'X', null,
    array['20000000-0000-4000-8000-0000000009a1']::uuid[], 'wizard')$$,
  '22023', 'invalid_input', 'an unknown statute is refused when adding staff'
);
select throws_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000090a', 'stat-new@example.test', 'employee', 'Nieuw',
    array['20000000-0000-4000-8000-0000000009a1']::uuid[], null, 'wizard')$$,
  '22023', 'invalid_input', 'an unknown statute is refused when inviting'
);
select lives_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000090a', 'stat-new@example.test', 'employee', 'Nieuw',
    array['20000000-0000-4000-8000-0000000009a1']::uuid[], null, 'student')$$,
  'inviting with a valid statute still works'
);
reset role;
select is(
  (select statute from public.employees where display_name = 'Nieuw' and organization_id = '10000000-0000-4000-8000-00000000090a'),
  'student', 'the invited employee has the chosen statute'
);
select is(
  (select metadata->>'statute' from public.audit_log where action = 'employee.staff_created'
    and organization_id = '10000000-0000-4000-8000-00000000090a' order by created_at limit 1),
  'interim', 'adding staff audits the statute'
);

-- 5. Rate limit ------------------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000901', '1 minute');
do $$
begin
  for i in 1..60 loop
    perform private.write_audit('10000000-0000-4000-8000-00000000090a', 'employee.statute_changed', 'employee', null, '{}'::jsonb);
  end loop;
end;
$$;
set local role authenticated;
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'flexi')$$,
  '54000', 'update_rate_limited', 'at most 60 statute changes per actor per hour'
);

reset role;
set local role anon;
select throws_ok(
  $$select public.rpc_set_employee_statute('40000000-0000-4000-8000-000000000908', 'flexi')$$,
  '42501', null, 'anon cannot change a statute'
);
reset role;

select finish();
rollback;
