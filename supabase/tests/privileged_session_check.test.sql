begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
-- auth.uid() prefers this legacy setting; blank it so request.jwt.claims wins.
set local "request.jwt.claim.sub" = '';

-- P45: privileged access (private.has_fresh_mfa) also needs the JWT's session in
-- auth.sessions, so sign-out everywhere and an MFA reset cut already-issued tokens.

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

-- Fixtures (rolled back). Org A: owner u1, manager u2 (manages site A1), employee u3,
-- admin u5. Org B: owner u4. Every person has an employee row (e1..e5) at their site.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000045' || lpad(n::text, 2, '0'))::uuid, 'p45-u' || n || '@example.test'
from generate_series(1, 5) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000450a', 'Session Org A'),
  ('10000000-0000-4000-8000-00000000450b', 'Session Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000045a1', '10000000-0000-4000-8000-00000000450a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000045b1', '10000000-0000-4000-8000-00000000450b', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000004501', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004501', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000004502', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004502', 'manager', 'active'),
  ('30000000-0000-4000-8000-000000004503', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004503', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000004504', '10000000-0000-4000-8000-00000000450b', '00000000-0000-4000-8000-000000004504', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000004505', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004505', 'admin', 'active');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000004501', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004501', 'Owner A'),
  ('40000000-0000-4000-8000-000000004502', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004502', 'Manager A'),
  ('40000000-0000-4000-8000-000000004503', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004503', 'Employee A'),
  ('40000000-0000-4000-8000-000000004504', '10000000-0000-4000-8000-00000000450b', '00000000-0000-4000-8000-000000004504', 'Owner B'),
  ('40000000-0000-4000-8000-000000004505', '10000000-0000-4000-8000-00000000450a', '00000000-0000-4000-8000-000000004505', 'Admin A');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000450a', '20000000-0000-4000-8000-0000000045a1', '40000000-0000-4000-8000-000000004501', null),
  ('10000000-0000-4000-8000-00000000450a', '20000000-0000-4000-8000-0000000045a1', '40000000-0000-4000-8000-000000004502', null),
  ('10000000-0000-4000-8000-00000000450a', '20000000-0000-4000-8000-0000000045a1', '40000000-0000-4000-8000-000000004503', null),
  ('10000000-0000-4000-8000-00000000450a', '20000000-0000-4000-8000-0000000045a1', '40000000-0000-4000-8000-000000004505', null),
  ('10000000-0000-4000-8000-00000000450b', '20000000-0000-4000-8000-0000000045b1', '40000000-0000-4000-8000-000000004504', null),
  ('10000000-0000-4000-8000-00000000450a', '20000000-0000-4000-8000-0000000045a1', null, '30000000-0000-4000-8000-000000004502');

-- The signed-in token of a person, kept to replay it after their sessions were revoked.
create temporary table tok (label text primary key, claims text) on commit drop;
grant select, insert on tok to authenticated, service_role;

-- Structure ---------------------------------------------------------------------------------

select ok(
  (select p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']
   from pg_catalog.pg_proc as p where p.oid = 'private.has_fresh_mfa()'::regprocedure),
  'has_fresh_mfa is a stable SECURITY DEFINER function with an empty search_path (it reads auth.sessions)'
);
select ok(
  not has_function_privilege('authenticated', 'private.has_fresh_mfa()', 'EXECUTE')
  and not has_function_privilege('anon', 'private.has_fresh_mfa()', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.has_fresh_mfa()', 'EXECUTE')
  and not has_function_privilege('public', 'private.has_fresh_mfa()', 'EXECUTE'),
  'has_fresh_mfa stays granted to no API role'
);

select ok(
  has_function_privilege('authenticated', 'public.rpc_am_privileged(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.rpc_am_privileged(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.rpc_am_privileged(uuid)', 'EXECUTE')
  and not has_function_privilege('public', 'public.rpc_am_privileged(uuid)', 'EXECUTE'),
  'rpc_am_privileged is executable by authenticated only'
);

-- A live session keeps privileged access ------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), true, 'owner with fresh MFA and a live session is privileged');
select is((select count(*) from public.employees), 5::bigint, 'and sees the whole organization');
select is(public.rpc_am_privileged('10000000-0000-4000-8000-00000000450a'), true, 'rpc_am_privileged says yes for the owner of A');
select pg_temp.login('00000000-0000-4000-8000-000000004502', '1 minute');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), true, 'manager with fresh MFA and a live session is privileged');
select is((select count(*) from public.employees), 4::bigint, 'and sees the employees of the managed site');
select pg_temp.login('00000000-0000-4000-8000-000000004504', '1 minute');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'the owner of org B is not privileged in org A');
select is((select count(*) from public.employees), 1::bigint, 'and sees only their own organization');
select is(public.rpc_am_privileged('10000000-0000-4000-8000-00000000450a'), false, 'cross-tenant: rpc_am_privileged is false for the owner of B in A');
select is(public.rpc_am_privileged('10000000-0000-4000-8000-00000000450b'), true, 'and true in B');

-- Deleting the session ends privileged access at once -----------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), true, 'before: the owner is privileged');
reset role;
select is(
  (select count(*) from auth.sessions where user_id = '00000000-0000-4000-8000-000000004501'),
  1::bigint, 'the owner has the one session the token names'
);
delete from auth.sessions where user_id = '00000000-0000-4000-8000-000000004501';
set local role authenticated;
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'after: the same token no longer makes the owner privileged');
select is((select count(*) from public.employees), 1::bigint, 'and falls back to self-only visibility');
select is(public.rpc_am_privileged('10000000-0000-4000-8000-00000000450a'), false, 'rpc_am_privileged says no once the session is gone');
select throws_ok(
  $$select public.rpc_sign_out_everywhere('40000000-0000-4000-8000-000000004503')$$,
  '42501', 'not_authorized', 'and a privileged RPC (require_privileged) refuses it'
);
select pg_temp.login('00000000-0000-4000-8000-000000004504', '1 minute');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450b'), true, 'cross-tenant: the other owner''s own session is unaffected');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), true, 'a new sign-in (new session) restores access');
select is(public.rpc_am_privileged(null), false, 'rpc_am_privileged is false for a null organization');
select is(public.rpc_am_privileged(gen_random_uuid()), false, 'and for an organization that does not exist');

-- The employee self-access path needs no session ----------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000004503');
reset role;
delete from auth.sessions where user_id = '00000000-0000-4000-8000-000000004503';
set local role authenticated;
select is(
  (select count(*) from public.employees where id = '40000000-0000-4000-8000-000000004503'),
  1::bigint, 'an employee without any session row still sees their own record'
);
select is((select count(*) from public.employees), 1::bigint, 'and nothing else');

-- A missing or malformed session_id fails closed, without an error ---------------------------

select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute', '{"session_id": "not-a-uuid"}');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'a non-uuid session_id is denied, not an error');
select is((select count(*) from public.employees), 1::bigint, 'and the RLS policies see only the own record');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute', '{"session_id": ""}');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'an empty session_id is denied');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute', '{"session_id": null}');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'a missing session_id is denied');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute', '{"session_id": 12345}');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'a numeric session_id is denied');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute', '{"session_id": ["x"]}');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'an array session_id is denied');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute', '{"session_id": "00000000-0000-4000-8000-00000000dead"}');
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'a well-formed id of a session that does not exist is denied');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute',
  jsonb_build_object('session_id', upper(pg_temp.session_for('00000000-0000-4000-8000-000000004501'))));
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), true, 'an upper-case spelling of a live session id still counts');

select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute',
  jsonb_build_object('session_id', pg_temp.session_for('00000000-0000-4000-8000-000000004503')));
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'a live session that belongs to another user is denied');

-- Sign out everywhere and an MFA reset cut off tokens that were already issued -----------------

select pg_temp.login('00000000-0000-4000-8000-000000004502', '1 minute');
insert into tok values ('manager', current_setting('request.jwt.claims'));
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), true, 'before sign-out everywhere the manager is privileged');
select pg_temp.login('00000000-0000-4000-8000-000000004501', '1 minute');
select is(
  public.rpc_sign_out_everywhere('40000000-0000-4000-8000-000000004502'),
  1, 'the owner signs the manager out everywhere (one session)'
);
select set_config('request.jwt.claims', (select claims from tok where label = 'manager'), true);
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'the manager''s already-issued token is dead for privileged access');
select is((select count(*) from public.employees), 1::bigint, 'the manager sees only their own record');

select pg_temp.login('00000000-0000-4000-8000-000000004505', '1 minute');
insert into tok values ('admin', current_setting('request.jwt.claims'));
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), true, 'before the MFA reset the admin is privileged');
reset role;
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select results_eq(
  $$select * from public.rpc_admin_reset_mfa('00000000-0000-4000-8000-000000004505')$$,
  $$values (0, 1, 1)$$,
  'the operator reset ends the admin''s session'
);
reset role;
set local role authenticated;
select set_config('request.jwt.claims', (select claims from tok where label = 'admin'), true);
select is(private.is_privileged('10000000-0000-4000-8000-00000000450a'), false, 'the admin''s already-issued token is dead for privileged access');

select * from finish();
rollback;
