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

select plan(74);

-- Fixtures (rolled back). Org A: owner u1, admin u2, manager u3 (manages A1),
-- employee u4 (A1 and A2), employee u6 (A2 only), manager u7 (manages A2),
-- admin u8 (works on A1), second owner u9, employee u10 (only the inactive
-- site A3), u11 (membership suspended), employees u12 and u14 (A1).
-- Login-less staff e13 (A1). Org B: owner u5 with site B1.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000019' || lpad(n::text, 2, '0'))::uuid, 'role-u' || n || '@example.test'
from generate_series(1, 14) as n;

insert into public.organizations (id, name, timezone) values
  ('10000000-0000-4000-8000-00000000190a', 'Roles Org A', 'Europe/Brussels'),
  ('10000000-0000-4000-8000-00000000190b', 'Roles Org B', 'Europe/Brussels');

insert into public.sites (id, organization_id, name, active) values
  ('20000000-0000-4000-8000-0000000019a1', '10000000-0000-4000-8000-00000000190a', 'Site A1', true),
  ('20000000-0000-4000-8000-0000000019a2', '10000000-0000-4000-8000-00000000190a', 'Site A2', true),
  ('20000000-0000-4000-8000-0000000019a3', '10000000-0000-4000-8000-00000000190a', 'Site A3', false),
  ('20000000-0000-4000-8000-0000000019b1', '10000000-0000-4000-8000-00000000190b', 'Site B1', true);

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-0000000019' || lpad(n::text, 2, '0'))::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000190b' else '10000000-0000-4000-8000-00000000190a' end::uuid,
  ('00000000-0000-4000-8000-0000000019' || lpad(n::text, 2, '0'))::uuid,
  (array['owner', 'admin', 'manager', 'employee', 'owner', 'employee', 'manager', 'admin', 'owner',
    'employee', 'employee', 'employee', 'employee', 'employee'])[n],
  case when n = 11 then 'suspended' else 'active' end
from generate_series(1, 14) as n;

insert into public.employees (id, organization_id, user_id, display_name, employee_code)
select ('40000000-0000-4000-8000-0000000019' || lpad(n::text, 2, '0'))::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000190b' else '10000000-0000-4000-8000-00000000190a' end::uuid,
  ('00000000-0000-4000-8000-0000000019' || lpad(n::text, 2, '0'))::uuid,
  'Role employee ' || n,
  'R-' || n
from generate_series(1, 14) as n;

insert into public.employees (id, organization_id, display_name, employee_code) values
  ('40000000-0000-4000-8000-000000001915', '10000000-0000-4000-8000-00000000190a', 'Los Medewerker', 'R-15');

-- Employee sites (the sites people work on).
insert into public.site_assignments (organization_id, site_id, employee_id) values
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '40000000-0000-4000-8000-000000001903'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '40000000-0000-4000-8000-000000001904'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a2', '40000000-0000-4000-8000-000000001904'),
  ('10000000-0000-4000-8000-00000000190b', '20000000-0000-4000-8000-0000000019b1', '40000000-0000-4000-8000-000000001905'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a2', '40000000-0000-4000-8000-000000001906'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a2', '40000000-0000-4000-8000-000000001907'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '40000000-0000-4000-8000-000000001908'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a3', '40000000-0000-4000-8000-000000001910'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '40000000-0000-4000-8000-000000001911'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '40000000-0000-4000-8000-000000001912'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '40000000-0000-4000-8000-000000001914'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '40000000-0000-4000-8000-000000001915');

-- Managed sites: u3 manages A1, u7 manages A2.
insert into public.site_assignments (organization_id, site_id, membership_id) values
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a1', '30000000-0000-4000-8000-000000001903'),
  ('10000000-0000-4000-8000-00000000190a', '20000000-0000-4000-8000-0000000019a2', '30000000-0000-4000-8000-000000001907');

-- 1. A manager sees the employees of their site -------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001903', '1 minute');
select is(
  (select count(*) from public.employees
    where id in ('40000000-0000-4000-8000-000000001904', '40000000-0000-4000-8000-000000001914')),
  2::bigint, 'before the change the manager sees the employees on their site'
);

-- 2. rpc_set_manager_sites ------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select lives_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a2', '20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  'an owner sets the sites of a manager'
);
reset role;
select is(
  (select array_agg(site_id order by site_id) from public.site_assignments
    where membership_id = '30000000-0000-4000-8000-000000001903'),
  array['20000000-0000-4000-8000-0000000019a1', '20000000-0000-4000-8000-0000000019a2']::uuid[],
  'the manager now manages both sites'
);
select results_eq(
  $$select actor_user_id, entity, entity_id, metadata
    from public.audit_log where action = 'member.sites_changed'$$,
  $$values ('00000000-0000-4000-8000-000000001901'::uuid, 'membership',
    '30000000-0000-4000-8000-000000001903'::uuid,
    '{"employee_id": "40000000-0000-4000-8000-000000001903",
      "previous_site_ids": ["20000000-0000-4000-8000-0000000019a1"],
      "site_ids": ["20000000-0000-4000-8000-0000000019a1", "20000000-0000-4000-8000-0000000019a2"]}'::jsonb)$$,
  'one audit row with the actor, the membership and site ids only'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select lives_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a1', '20000000-0000-4000-8000-0000000019a2']::uuid[])$$,
  'the same sites again are a no-op'
);
reset role;
select is(
  (select count(*) from public.audit_log where action = 'member.sites_changed'),
  1::bigint, 'the no-op wrote no audit row'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001902', '1 minute');
select lives_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001907',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  'an admin sets the sites of a manager'
);
reset role;
select is(
  (select array_agg(site_id) from public.site_assignments where membership_id = '30000000-0000-4000-8000-000000001907'),
  array['20000000-0000-4000-8000-0000000019a1']::uuid[],
  'the sites of the manager were replaced, not added to'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903', '{}')$$,
  '22023', 'site_required', 'a manager keeps at least one site'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019b1']::uuid[])$$,
  '22023', 'invalid_site', 'a site of another organization is refused'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a3']::uuid[])$$,
  '22023', 'invalid_site', 'an inactive site is refused'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001904',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '22023', 'not_a_manager', 'only the sites of a manager can be set'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001915',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '22023', 'employee_has_no_login', 'staff without a login has no managed sites'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001911',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '55000', 'member_not_active', 'a suspended member has no managed sites to set'
);
select throws_ok(
  $$select public.rpc_set_manager_sites(gen_random_uuid(), array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'an unknown employee is not authorized'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001905',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'the owner of org A cannot touch a person of org B'
);

select pg_temp.login('00000000-0000-4000-8000-000000001903', '1 minute');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001907',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'a manager cannot change managed sites'
);
select pg_temp.login('00000000-0000-4000-8000-000000001904', '1 minute');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'an employee cannot change managed sites'
);
select pg_temp.login('00000000-0000-4000-8000-000000001901', '13 hours');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'stale MFA cannot change managed sites'
);
select pg_temp.login('00000000-0000-4000-8000-000000001901');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'a session without a second factor cannot change managed sites'
);
select pg_temp.login('00000000-0000-4000-8000-000000001905', '1 minute');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'the owner of org B cannot change managed sites in org A'
);
select throws_ok(
  $$select private.set_manager_sites('40000000-0000-4000-8000-000000001903',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', null, 'the private function is not executable by authenticated'
);

-- 3. rpc_change_member_role: the owner ----------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001906', 'manager')$$,
  'an owner promotes an employee to manager'
);
reset role;
select is(
  (select role from public.memberships where id = '30000000-0000-4000-8000-000000001906'),
  'manager', 'the membership has the new role'
);
select is(
  (select array_agg(site_id) from public.site_assignments where membership_id = '30000000-0000-4000-8000-000000001906'),
  array['20000000-0000-4000-8000-0000000019a2']::uuid[],
  'the new manager manages the sites the person works on'
);
select results_eq(
  $$select actor_user_id, entity, entity_id, metadata
    from public.audit_log
    where action = 'member.role_changed' and entity_id = '30000000-0000-4000-8000-000000001906'$$,
  $$values ('00000000-0000-4000-8000-000000001901'::uuid, 'membership',
    '30000000-0000-4000-8000-000000001906'::uuid,
    '{"employee_id": "40000000-0000-4000-8000-000000001906", "from": "employee", "to": "manager",
      "site_ids": ["20000000-0000-4000-8000-0000000019a2"]}'::jsonb)$$,
  'the promotion is audited with ids and the old and new role'
);

-- Demotion: sites gone, sessions ended, the manager no longer sees the employees.
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001903', 'employee')$$,
  'an owner demotes a manager to employee'
);
reset role;
select is(
  (select role from public.memberships where id = '30000000-0000-4000-8000-000000001903'),
  'employee', 'the membership is an employee now'
);
select is(
  (select count(*) from public.site_assignments where membership_id = '30000000-0000-4000-8000-000000001903'),
  0::bigint, 'the managed sites were deleted in the same transaction'
);
select is(
  (select count(*) from public.audit_log
    where action = 'member.signed_out_everywhere' and entity_id = '40000000-0000-4000-8000-000000001903'),
  0::bigint, 'a demotion signs nobody out (access follows the live role, other employers stay untouched)'
);
select results_eq(
  $$select metadata from public.audit_log
    where action = 'member.role_changed' and entity_id = '30000000-0000-4000-8000-000000001903'$$,
  $$values ('{"employee_id": "40000000-0000-4000-8000-000000001903", "from": "manager", "to": "employee"}'::jsonb)$$,
  'the demotion is audited with the old and new role only'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001903', '1 minute');
select is(
  (select count(*) from public.employees
    where id in ('40000000-0000-4000-8000-000000001904', '40000000-0000-4000-8000-000000001914')),
  0::bigint, 'a demoted manager no longer sees the employees of the site'
);
select is(
  (select count(*) from public.employees where id = '40000000-0000-4000-8000-000000001903'),
  1::bigint, 'but still sees their own record'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001907',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '42501', 'not_authorized', 'and cannot use manager rights any more'
);

-- Admin grants and removals.
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001904', 'admin')$$,
  'an owner makes an employee admin'
);
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001908', 'manager')$$,
  'an owner turns an admin into a manager'
);
reset role;
select is(
  (select role from public.memberships where id = '30000000-0000-4000-8000-000000001904'),
  'admin', 'the new admin has the admin role'
);
select is(
  (select array_agg(site_id) from public.site_assignments where membership_id = '30000000-0000-4000-8000-000000001908'),
  array['20000000-0000-4000-8000-0000000019a1']::uuid[],
  'the former admin manages the sites they work on'
);

-- The owner is immune, ownership is never granted, nobody changes themselves.
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001909', 'admin')$$,
  '42501', 'not_authorized', 'an owner cannot demote another owner'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001901', 'admin')$$,
  '42501', 'self_change_not_allowed', 'an owner cannot change their own role'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001912', 'owner')$$,
  '22023', 'invalid_role', 'ownership is never granted in the app'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001912', 'wizard')$$,
  '22023', 'invalid_role', 'an unknown role is refused'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001912', null)$$,
  '22023', 'invalid_role', 'a missing role is refused'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001910', 'manager')$$,
  '22023', 'site_required', 'a manager needs at least one active site'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001915', 'manager')$$,
  '22023', 'employee_has_no_login', 'staff without a login has no role'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001911', 'manager')$$,
  '55000', 'member_not_active', 'a suspended membership cannot be promoted'
);
select throws_ok(
  $$select public.rpc_change_member_role(gen_random_uuid(), 'manager')$$,
  '42501', 'not_authorized', 'an unknown employee is not authorized'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001905', 'manager')$$,
  '42501', 'not_authorized', 'the owner of org A cannot change a role in org B'
);
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001906', 'manager')$$,
  'the same role again is a no-op'
);
reset role;
select is(
  (select count(*) from public.audit_log
    where action = 'member.role_changed' and entity_id = '30000000-0000-4000-8000-000000001906'),
  1::bigint, 'the no-op wrote no second audit row'
);
select is(
  (select role from public.memberships where id = '30000000-0000-4000-8000-000000001910'),
  'employee', 'a refused promotion left the role as it was'
);
select is(
  (select count(*) from public.memberships where role = 'owner' and organization_id = '10000000-0000-4000-8000-00000000190a'),
  2::bigint, 'the owners of org A are still owners'
);

-- 4. rpc_change_member_role: the admin ---------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001902', '1 minute');
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001912', 'manager')$$,
  'an admin promotes an employee to manager'
);
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001912', 'employee')$$,
  'an admin demotes a manager to employee'
);
select lives_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001907', 'employee')$$,
  'an admin demotes another manager'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001912', 'admin')$$,
  '42501', 'role_not_allowed', 'an admin cannot make anyone admin'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001904', 'manager')$$,
  '42501', 'not_authorized', 'an admin cannot demote an admin'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001901', 'manager')$$,
  '42501', 'not_authorized', 'an admin cannot touch an owner'
);
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001902', 'manager')$$,
  '42501', 'self_change_not_allowed', 'an admin cannot change their own role'
);

-- 5. Other callers --------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000001908', '1 minute');
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '42501', 'not_authorized', 'a manager cannot change roles'
);
select pg_temp.login('00000000-0000-4000-8000-000000001910', '1 minute');
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '42501', 'not_authorized', 'an employee cannot change roles'
);
select pg_temp.login('00000000-0000-4000-8000-000000001901', '13 hours');
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '42501', 'not_authorized', 'stale MFA cannot change a role'
);
select pg_temp.login('00000000-0000-4000-8000-000000001901');
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '42501', 'not_authorized', 'a session without a second factor cannot change a role'
);
select pg_temp.login('00000000-0000-4000-8000-000000001905', '1 minute');
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '42501', 'not_authorized', 'the owner of org B cannot change a role in org A'
);
select throws_ok(
  $$select private.change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '42501', null, 'the private function is not executable by authenticated'
);

reset role;
select is(
  (select role from public.memberships where id = '30000000-0000-4000-8000-000000001914'),
  'employee', 'refused changes left the role as it was'
);

-- A manager who left, or is inactive, keeps their managed sites as they were.
update public.employees set active = false, left_at = current_date - 1
  where id = '40000000-0000-4000-8000-000000001908';
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001908',
    array['20000000-0000-4000-8000-0000000019a2']::uuid[])$$,
  '55000', 'employee_left', 'the managed sites of someone who left cannot change'
);
reset role;
update public.employees set left_at = null where id = '40000000-0000-4000-8000-000000001908';
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001908',
    array['20000000-0000-4000-8000-0000000019a2']::uuid[])$$,
  '55000', 'member_not_active', 'the managed sites of an inactive person cannot change'
);
reset role;
update public.employees set active = true where id = '40000000-0000-4000-8000-000000001908';

-- 6. Invitations: a person who left -----------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
select throws_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000190a', 'role-u11@example.test', 'employee', 'X',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '23505', 'already_member_suspended', 'the e-mail of a suspended member gets its own refusal'
);
select throws_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000190a', 'role-u12@example.test', 'employee', 'X',
    array['20000000-0000-4000-8000-0000000019a1']::uuid[])$$,
  '23505', 'already_member', 'the e-mail of an active member is still already_member'
);

-- 7. Rate limit -------------------------------------------------------------------------------------

reset role;
select pg_temp.login('00000000-0000-4000-8000-000000001901', '1 minute');
do $$
begin
  for i in 1..60 loop
    perform private.write_audit('10000000-0000-4000-8000-00000000190a', 'member.role_changed', 'membership', null, '{}'::jsonb);
    perform private.write_audit('10000000-0000-4000-8000-00000000190a', 'member.sites_changed', 'membership', null, '{}'::jsonb);
  end loop;
end;
$$;
set local role authenticated;
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '54000', 'update_rate_limited', 'at most 60 role changes per actor per hour'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001908',
    array['20000000-0000-4000-8000-0000000019a2']::uuid[])$$,
  '54000', 'update_rate_limited', 'at most 60 managed-site changes per actor per hour'
);

reset role;
set local role anon;
select throws_ok(
  $$select public.rpc_change_member_role('40000000-0000-4000-8000-000000001914', 'manager')$$,
  '42501', null, 'anon cannot change a role'
);
select throws_ok(
  $$select public.rpc_set_manager_sites('40000000-0000-4000-8000-000000001908',
    array['20000000-0000-4000-8000-0000000019a2']::uuid[])$$,
  '42501', null, 'anon cannot change managed sites'
);
reset role;

select finish();
rollback;
