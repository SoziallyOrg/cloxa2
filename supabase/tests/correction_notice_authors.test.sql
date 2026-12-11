begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

-- P47: rpc_manager_correction_authors gives an employee the name of the person who
-- changed their hours, for their own approved manager corrections only.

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

-- Sign in as p_sub (aal1: an employee needs no MFA).
create function pg_temp.login(p_sub text)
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
    'aal', 'aal1',
    'amr', jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', v_now))
  )::text, true);
end;
$$;

select plan(14);

-- Fixtures (rolled back). Org A: owner Olga (u1), manager Mia (u2), employees Emma (u3)
-- and Ellis (u4), admin without an employee row (u5), suspended employee Sam (u8). Org B:
-- owner Bob (u6) and employee Bea (u7).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000470' || n)::uuid, 'correction-notice-u' || n || '@example.test'
from generate_series(1, 8) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-000000004701', 'Notice Org A'),
  ('10000000-0000-4000-8000-000000004702', 'Notice Org B');

insert into public.memberships (organization_id, user_id, role, status) values
  ('10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004701', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004702', 'manager', 'active'),
  ('10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004703', 'employee', 'active'),
  ('10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004704', 'employee', 'active'),
  ('10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004705', 'admin', 'active'),
  ('10000000-0000-4000-8000-000000004702', '00000000-0000-4000-8000-000000004706', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000004702', '00000000-0000-4000-8000-000000004707', 'employee', 'active'),
  ('10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004708', 'employee', 'suspended');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000004701', '10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004701', 'Olga Owner'),
  ('40000000-0000-4000-8000-000000004702', '10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004702', 'Mia Manager'),
  ('40000000-0000-4000-8000-000000004703', '10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004703', 'Emma Employee'),
  ('40000000-0000-4000-8000-000000004704', '10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004704', 'Ellis Employee'),
  ('40000000-0000-4000-8000-000000004706', '10000000-0000-4000-8000-000000004702', '00000000-0000-4000-8000-000000004706', 'Bob Owner'),
  ('40000000-0000-4000-8000-000000004707', '10000000-0000-4000-8000-000000004702', '00000000-0000-4000-8000-000000004707', 'Bea Employee'),
  ('40000000-0000-4000-8000-000000004708', '10000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004708', 'Sam Suspended');

-- c1: Mia changed Emma's hours. c2: the admin (no employee row) did. c3: Mia changed
-- Ellis's. c4: Emma's own request, approved by Mia (origin employee). c5: Olga corrected
-- her own record. c6: Bob changed Bea's (org B). c7: Mia changed Sam's (suspended).
insert into public.correction_requests (
  id, organization_id, employee_id, requested_by, kind, proposed, reason, status, decided_by, decided_at, origin
)
select id::uuid, org::uuid, employee::uuid, requested_by::uuid, 'add', '{"events": []}'::jsonb, 'Vergeten uit te klokken',
  'approved', decider::uuid, now(), origin
from (values
  ('50000000-0000-4000-8000-000000004701', '10000000-0000-4000-8000-000000004701', '40000000-0000-4000-8000-000000004703', '00000000-0000-4000-8000-000000004702', '00000000-0000-4000-8000-000000004702', 'manager'),
  ('50000000-0000-4000-8000-000000004702', '10000000-0000-4000-8000-000000004701', '40000000-0000-4000-8000-000000004703', '00000000-0000-4000-8000-000000004705', '00000000-0000-4000-8000-000000004705', 'manager'),
  ('50000000-0000-4000-8000-000000004703', '10000000-0000-4000-8000-000000004701', '40000000-0000-4000-8000-000000004704', '00000000-0000-4000-8000-000000004702', '00000000-0000-4000-8000-000000004702', 'manager'),
  ('50000000-0000-4000-8000-000000004704', '10000000-0000-4000-8000-000000004701', '40000000-0000-4000-8000-000000004703', '00000000-0000-4000-8000-000000004703', '00000000-0000-4000-8000-000000004702', 'employee'),
  ('50000000-0000-4000-8000-000000004705', '10000000-0000-4000-8000-000000004701', '40000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004701', '00000000-0000-4000-8000-000000004701', 'manager'),
  ('50000000-0000-4000-8000-000000004706', '10000000-0000-4000-8000-000000004702', '40000000-0000-4000-8000-000000004707', '00000000-0000-4000-8000-000000004706', '00000000-0000-4000-8000-000000004706', 'manager'),
  ('50000000-0000-4000-8000-000000004707', '10000000-0000-4000-8000-000000004701', '40000000-0000-4000-8000-000000004708', '00000000-0000-4000-8000-000000004702', '00000000-0000-4000-8000-000000004702', 'manager')
) as fixture (id, org, employee, requested_by, decider, origin);

set local role authenticated;

-- Emma: her two manager corrections, with the author's name (null without an employee row).
select pg_temp.login('00000000-0000-4000-8000-000000004703');
select results_eq(
  $$select correction_id, author_name from public.rpc_manager_correction_authors(
      array['50000000-0000-4000-8000-000000004701', '50000000-0000-4000-8000-000000004702']::uuid[])
    order by correction_id$$,
  $$values ('50000000-0000-4000-8000-000000004701'::uuid, 'Mia Manager'::text),
           ('50000000-0000-4000-8000-000000004702'::uuid, null::text)$$,
  'an employee gets the author of their own manager corrections (null name without employee row)'
);

select is_empty(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004703']::uuid[])$$,
  'an employee gets nothing for another employee''s correction (same organization)'
);

select is_empty(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004704']::uuid[])$$,
  'an employee''s own request (origin employee) gives no author'
);

select is_empty(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004706']::uuid[])$$,
  'cross-tenant: an employee gets nothing for a correction of another organization'
);

-- Olga corrected her own record: nobody is notified of their own action.
select pg_temp.login('00000000-0000-4000-8000-000000004701');
select is_empty(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004705']::uuid[])$$,
  'a change to one''s own record gives no author'
);

-- The manager asks about Emma's correction: not theirs to read through this function.
select pg_temp.login('00000000-0000-4000-8000-000000004702');
select is_empty(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004701']::uuid[])$$,
  'a manager gets nothing for an employee''s correction'
);

-- Another organization's owner.
select pg_temp.login('00000000-0000-4000-8000-000000004706');
select is_empty(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004701']::uuid[])$$,
  'cross-tenant: another organization''s owner gets nothing'
);

-- Sam's membership is suspended: nothing, not even their own correction.
select pg_temp.login('00000000-0000-4000-8000-000000004708');
select is_empty(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004707']::uuid[])$$,
  'a suspended caller gets nothing'
);

-- Input limits.
select pg_temp.login('00000000-0000-4000-8000-000000004703');
select throws_ok(
  $$select * from public.rpc_manager_correction_authors(array(select gen_random_uuid() from generate_series(1, 21)))$$,
  '22023', 'invalid_request', 'more than 20 ids is refused'
);
select throws_ok(
  $$select * from public.rpc_manager_correction_authors(null)$$,
  '22023', 'invalid_request', 'null ids are refused'
);

-- No access without a login, and the private function is out of reach.
reset role;
set local role anon;
select throws_ok(
  $$select * from public.rpc_manager_correction_authors(array['50000000-0000-4000-8000-000000004701']::uuid[])$$,
  '42501', null, 'anon cannot call the function'
);
reset role;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004703');
select throws_ok(
  $$select * from private.manager_correction_authors(array['50000000-0000-4000-8000-000000004701']::uuid[])$$,
  '42501', null, 'the private function is not reachable for users'
);

reset role;
select ok(
  has_function_privilege('authenticated', 'public.rpc_manager_correction_authors(uuid[])', 'execute'),
  'authenticated may execute the wrapper'
);
select ok(
  not has_function_privilege('anon', 'public.rpc_manager_correction_authors(uuid[])', 'execute'),
  'anon may not execute the wrapper'
);

select * from finish();
rollback;
