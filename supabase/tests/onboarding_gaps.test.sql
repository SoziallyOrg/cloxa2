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

select plan(123);

-- Fixtures (rolled back). Org A (timezone Lisbon): owner u1, admin u2, manager u3
-- (manages A1 and A4), employee u4 (A1 and A2), employee u6 (A2 only), manager u7
-- (manages A1). Login-less staff e8 (A1); e9 left, e10 anonymised, e11 inactive.
-- A3 is an inactive site. Org B: owner u5 with site B1. u20..u23 are auth users
-- that already exist when someone is invited (u21 is deleted).
insert into auth.users (id, email, deleted_at)
select ('00000000-0000-4000-8000-0000000008' || lpad(n::text, 2, '0'))::uuid, 'onb-u' || n || '@example.test', null
from generate_series(1, 7) as n;
insert into auth.users (id, email, deleted_at) values
  ('00000000-0000-4000-8000-000000000820', 'exists@example.test', null),
  ('00000000-0000-4000-8000-000000000821', 'gone@example.test', now()),
  ('00000000-0000-4000-8000-000000000822', 'late@example.test', null),
  ('00000000-0000-4000-8000-000000000823', 'revoked-x@example.test', null),
  ('00000000-0000-4000-8000-000000000824', 'accept@example.test', null),
  ('00000000-0000-4000-8000-000000000825', 'expacc@example.test', null);

insert into public.organizations (id, name, timezone) values
  ('10000000-0000-4000-8000-00000000080a', 'Onboarding Org A', 'Europe/Lisbon'),
  ('10000000-0000-4000-8000-00000000080b', 'Onboarding Org B', 'Europe/Brussels');

insert into public.sites (id, organization_id, name, active) values
  ('20000000-0000-4000-8000-0000000008a1', '10000000-0000-4000-8000-00000000080a', 'Site A1', true),
  ('20000000-0000-4000-8000-0000000008a2', '10000000-0000-4000-8000-00000000080a', 'Site A2', true),
  ('20000000-0000-4000-8000-0000000008a3', '10000000-0000-4000-8000-00000000080a', 'Site A3', false),
  ('20000000-0000-4000-8000-0000000008a4', '10000000-0000-4000-8000-00000000080a', 'Site A4', true),
  ('20000000-0000-4000-8000-0000000008b1', '10000000-0000-4000-8000-00000000080b', 'Site B1', true);

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-0000000008' || lpad(n::text, 2, '0'))::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000080b' else '10000000-0000-4000-8000-00000000080a' end::uuid,
  ('00000000-0000-4000-8000-0000000008' || lpad(n::text, 2, '0'))::uuid,
  (array['owner', 'admin', 'manager', 'employee', 'owner', 'employee', 'manager'])[n],
  'active'
from generate_series(1, 7) as n;

insert into public.employees (id, organization_id, user_id, display_name, employee_code)
select ('40000000-0000-4000-8000-0000000008' || lpad(n::text, 2, '0'))::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000080b' else '10000000-0000-4000-8000-00000000080a' end::uuid,
  ('00000000-0000-4000-8000-0000000008' || lpad(n::text, 2, '0'))::uuid,
  'Onb employee ' || n,
  'E-' || n
from generate_series(1, 7) as n;

insert into public.employees (id, organization_id, display_name, employee_code, active, left_at, anonymised_at) values
  ('40000000-0000-4000-8000-000000000808', '10000000-0000-4000-8000-00000000080a', 'Los Medewerker', 'L-8', true, null, null),
  ('40000000-0000-4000-8000-000000000809', '10000000-0000-4000-8000-00000000080a', 'Vertrokken', null, false, current_date - 1, null),
  ('40000000-0000-4000-8000-000000000810', '10000000-0000-4000-8000-00000000080a', 'Anoniem', null, false, current_date - 1, now()),
  ('40000000-0000-4000-8000-000000000811', '10000000-0000-4000-8000-00000000080a', 'Niet actief', null, false, null, null);

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000801', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000802', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000803', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000804', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a2', '40000000-0000-4000-8000-000000000804', null),
  ('10000000-0000-4000-8000-00000000080b', '20000000-0000-4000-8000-0000000008b1', '40000000-0000-4000-8000-000000000805', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a2', '40000000-0000-4000-8000-000000000806', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000807', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000808', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000809', null),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '40000000-0000-4000-8000-000000000811', null);

-- Managers manage sites through their membership.
insert into public.site_assignments (organization_id, site_id, membership_id) values
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '30000000-0000-4000-8000-000000000803'),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a4', '30000000-0000-4000-8000-000000000803'),
  ('10000000-0000-4000-8000-00000000080a', '20000000-0000-4000-8000-0000000008a1', '30000000-0000-4000-8000-000000000807');

create temporary table made (label text, id uuid) on commit drop;
grant select, insert on made to authenticated, service_role;

-- 1. rpc_create_staff -------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');

insert into made select 'staff', public.rpc_create_staff(
  '10000000-0000-4000-8000-00000000080a', '  Schoonmaak Sofie ', ' S-1 ',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);

select ok((select id is not null from made where label = 'staff'), 'a manager adds staff without a login on a managed site');
select results_eq(
  $$select display_name, employee_code, user_id, active, statute, language, left_at
    from public.employees where id = (select id from made where label = 'staff')$$,
  $$values ('Schoonmaak Sofie'::text, 'S-1'::text, null::uuid, true, 'other'::text, 'nl-BE'::text, null::date)$$,
  'the staff row has no login, a trimmed name and code, and default statute and language'
);
select is(
  (select array_agg(site_id) from public.site_assignments where employee_id = (select id from made where label = 'staff')),
  array['20000000-0000-4000-8000-0000000008a1']::uuid[],
  'the staff member is assigned to the requested site'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008a2']::uuid[])$$,
  '42501', 'site_not_managed', 'a manager cannot place staff on an unmanaged site'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null, '{}')$$,
  '22023', 'site_required', 'staff need at least one site'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008a3']::uuid[])$$,
  '22023', 'invalid_site', 'an inactive site is refused'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008b1']::uuid[])$$,
  '22023', 'invalid_site', 'a site of another organization is refused'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', '   ', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '22023', 'invalid_input', 'a blank name is refused'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'Dubbel', 'S-1',
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '23505', 'employee_code_in_use', 'an employee code is unique per organization'
);

select pg_temp.login('00000000-0000-4000-8000-000000000803', '13 hours');
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'stale MFA cannot add staff'
);
select pg_temp.login('00000000-0000-4000-8000-000000000804', '1 minute');
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'an employee cannot add staff'
);
select pg_temp.login('00000000-0000-4000-8000-000000000805', '1 minute');
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'the owner of org B cannot add staff to org A'
);
select throws_ok(
  $$select private.create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', null, 'the private function is not executable by authenticated'
);

select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
insert into made select 'staff2', public.rpc_create_staff(
  '10000000-0000-4000-8000-00000000080a', 'Keuken Karim', null,
  array['20000000-0000-4000-8000-0000000008a1', '20000000-0000-4000-8000-0000000008a2', '20000000-0000-4000-8000-0000000008a1']::uuid[]);
select is(
  (select count(*) from public.site_assignments where employee_id = (select id from made where label = 'staff2')),
  2::bigint, 'an admin adds staff on several sites (duplicates collapse)'
);

reset role;
select results_eq(
  $$select actor_user_id, metadata ? 'display_name', metadata ? 'employee_code'
    from public.audit_log where action = 'employee.staff_created' and entity_id = (select id from made where label = 'staff')$$,
  $$values ('00000000-0000-4000-8000-000000000803'::uuid, false, false)$$,
  'adding staff writes one audit row by the actor, without name or code'
);

select pg_temp.login('00000000-0000-4000-8000-000000000801', '1 minute');
do $$
begin
  for i in 1..60 loop
    perform private.write_audit('10000000-0000-4000-8000-00000000080a', 'employee.staff_created', 'employee', null, '{}'::jsonb);
  end loop;
end;
$$;
set local role authenticated;
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'Teveel', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '54000', 'staff_rate_limited', 'at most 60 staff additions per actor per hour'
);

-- 2. rpc_update_employee -------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');
select lives_ok(
  $$select public.rpc_update_employee((select id from made where label = 'staff'), ' Schoonmaak Sophie ', 'S-9',
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  'a manager fixes the name and code of staff on a managed site'
);
select results_eq(
  $$select display_name, employee_code from public.employees where id = (select id from made where label = 'staff')$$,
  $$values ('Schoonmaak Sophie'::text, 'S-9'::text)$$,
  'the name is trimmed and the code changed'
);
select lives_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', 'E-4',
    array['20000000-0000-4000-8000-0000000008a4']::uuid[])$$,
  'a manager moves an employee between managed sites'
);
select is(
  (select array_agg(site_id order by site_id) from public.site_assignments
   where employee_id = '40000000-0000-4000-8000-000000000804'),
  array['20000000-0000-4000-8000-0000000008a2', '20000000-0000-4000-8000-0000000008a4']::uuid[],
  'a manager changes managed sites only: the unmanaged site stays'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', 'E-4',
    array['20000000-0000-4000-8000-0000000008a2']::uuid[])$$,
  '42501', 'site_not_managed', 'a manager cannot name an unmanaged site'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', 'E-4', '{}')$$,
  '42501', 'site_not_managed', 'a manager cannot take an employee out of all managed sites'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000807', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'a manager cannot edit a manager'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000802', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'a manager cannot edit an admin'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000806', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'a manager cannot edit an employee outside their sites'
);
select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000801', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'an admin cannot edit an owner'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', '  ', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '22023', 'invalid_input', 'a blank name is refused'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', 'S-9',
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '23505', 'employee_code_in_use', 'a code used by someone else is refused'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', 'E-4',
    array['20000000-0000-4000-8000-0000000008a3']::uuid[])$$,
  '22023', 'invalid_site', 'an inactive site is refused'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', 'E-4',
    array['20000000-0000-4000-8000-0000000008b1']::uuid[])$$,
  '22023', 'invalid_site', 'a site of another organization is refused'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000809', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '55000', 'employee_left', 'someone who left cannot be edited'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000810', 'X', null, '{}')$$,
  '22023', 'employee_anonymised', 'an anonymised person cannot be edited'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000811', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '22023', 'employee_inactive', 'an inactive person cannot be edited'
);
select throws_ok(
  $$select public.rpc_update_employee(gen_random_uuid(), 'X', null, '{}')$$,
  '42501', 'not_authorized', 'an unknown employee is not authorized, like one out of scope'
);

-- An open shift pins the site it is on (admin, and the site rules below).
select pg_temp.login('00000000-0000-4000-8000-000000000804');
select lives_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000008a2')$$,
  'the employee clocks in at A2'
);
select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', 'E-4',
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '55000', 'open_shift_at_site', 'a site cannot be removed while the person is clocked in there'
);

-- 3. Sites ----------------------------------------------------------------------------------------

select throws_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000008a2', 'Site A2', false)$$,
  '55000', 'site_has_open_shifts', 'a site cannot be deactivated while someone is clocked in there'
);

select pg_temp.login('00000000-0000-4000-8000-000000000804');
select lives_ok(
  $$select public.rpc_clock('clock_out', gen_random_uuid(), '20000000-0000-4000-8000-0000000008a2')$$,
  'the employee clocks out again'
);
select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select lives_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  'an admin sets the sites exactly and clears the code'
);
select results_eq(
  $$select e.employee_code, (select array_agg(a.site_id) from public.site_assignments as a where a.employee_id = e.id)
    from public.employees as e where e.id = '40000000-0000-4000-8000-000000000804'$$,
  $$values (null::text, array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  'the code is cleared and only the requested site is left'
);
select results_eq(
  $$select metadata -> 'changed', metadata ? 'display_name', metadata ? 'employee_code'
    from public.audit_log where action = 'employee.updated' and entity_id = '40000000-0000-4000-8000-000000000804'
    order by created_at desc limit 1$$,
  $$values ('["employee_code", "sites"]'::jsonb, false, false)$$,
  'the audit row names the changed fields, not their values'
);
select lives_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  'saving the same values again succeeds'
);
select is(
  (select count(*) from public.audit_log where action = 'employee.updated' and entity_id = '40000000-0000-4000-8000-000000000804'),
  2::bigint, 'a save without changes writes no audit row (the manager move and the admin change are the two)'
);

select pg_temp.login('00000000-0000-4000-8000-000000000804', '1 minute');
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Eigen naam', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'an employee cannot edit even their own row'
);
select pg_temp.login('00000000-0000-4000-8000-000000000802', '13 hours');
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'stale MFA cannot edit'
);
select pg_temp.login('00000000-0000-4000-8000-000000000805', '1 minute');
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'the owner of org B cannot edit an org A employee'
);

select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
insert into made select 'magazijn', public.rpc_create_site('10000000-0000-4000-8000-00000000080a', '  Magazijn  ');
select ok((select id is not null from made where label = 'magazijn'), 'an admin adds a site');
select results_eq(
  $$select name, timezone, active from public.sites where id = (select id from made where label = 'magazijn')$$,
  $$values ('Magazijn'::text, 'Europe/Lisbon'::text, true)$$,
  'the site is trimmed, active and in the organization timezone'
);
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000080a', 'MAGAZIJN')$$,
  '23505', 'site_name_in_use', 'site names are unique per organization, case-insensitively'
);
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000080a', '  ')$$,
  '22023', 'invalid_name', 'a blank site name is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000080a', 'Door manager')$$,
  '42501', 'not_authorized', 'a manager cannot add a site'
);
select throws_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000008a1', 'Door manager', true)$$,
  '42501', 'not_authorized', 'a manager cannot change a site'
);
select pg_temp.login('00000000-0000-4000-8000-000000000802', '13 hours');
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000080a', 'Verlopen MFA')$$,
  '42501', 'not_authorized', 'stale MFA cannot add a site'
);
select pg_temp.login('00000000-0000-4000-8000-000000000805', '1 minute');
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000080a', 'Org B naar A')$$,
  '42501', 'not_authorized', 'the owner of org B cannot add a site to org A'
);
select throws_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000008a1', 'Org B naar A', true)$$,
  '42501', 'not_authorized', 'the owner of org B cannot change an org A site'
);
select throws_ok(
  $$select public.rpc_update_site(gen_random_uuid(), 'Onbekend', true)$$,
  '42501', 'not_authorized', 'an unknown site is not authorized'
);
select throws_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000008b1', 'Site B1', false)$$,
  '55000', 'last_active_site', 'the last active site cannot be deactivated'
);

select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select lives_ok(
  $$select public.rpc_update_site((select id from made where label = 'magazijn'), 'Groot magazijn', true)$$,
  'an admin renames a site'
);
select throws_ok(
  $$select public.rpc_update_site((select id from made where label = 'magazijn'), 'site a1', true)$$,
  '23505', 'site_name_in_use', 'a rename cannot take another site''s name'
);
select throws_ok(
  $$select public.rpc_update_site((select id from made where label = 'magazijn'), 'Groot magazijn', null)$$,
  '22023', 'invalid_input', 'the active flag is required'
);
select lives_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000008a2', 'Site A2', false)$$,
  'a site without clocked-in people can be deactivated'
);
select results_eq(
  $$select active, (select count(*) from public.site_assignments where site_id = s.id)
    from public.sites as s where s.id = '20000000-0000-4000-8000-0000000008a2'$$,
  $$values (false, 2::bigint)$$,
  'deactivating keeps the assignments (reactivating restores them)'
);
select pg_temp.login('00000000-0000-4000-8000-000000000806');
select throws_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000008a2')$$,
  '42501', 'site_not_assigned', 'nobody can clock at a deactivated site'
);
select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000080a', 'X', null,
    array['20000000-0000-4000-8000-0000000008a2']::uuid[])$$,
  '22023', 'invalid_site', 'staff cannot be placed on a deactivated site'
);
select lives_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000008a2', 'Site A2', true)$$,
  'a site can be reactivated'
);
select lives_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000008a2', 'Site A2', true)$$,
  'saving a site without changes succeeds'
);

reset role;
select results_eq(
  $$select action, entity, actor_user_id, metadata from public.audit_log
    where entity = 'site' and organization_id = '10000000-0000-4000-8000-00000000080a' order by created_at$$,
  $$values
    ('site.created'::text, 'site'::text, '00000000-0000-4000-8000-000000000802'::uuid, '{}'::jsonb),
    ('site.updated', 'site', '00000000-0000-4000-8000-000000000802', '{"active": true, "renamed": true, "was_active": true}'::jsonb),
    ('site.updated', 'site', '00000000-0000-4000-8000-000000000802', '{"active": false, "renamed": false, "was_active": true}'::jsonb),
    ('site.updated', 'site', '00000000-0000-4000-8000-000000000802', '{"active": true, "renamed": false, "was_active": false}'::jsonb)$$,
  'site changes are audited (and a no-op is not)'
);

-- The cap on sites per organization (A has 5, B 1).
insert into public.sites (organization_id, name)
select '10000000-0000-4000-8000-00000000080a', 'Extra ' || n from generate_series(1, 45) as n;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000080a', 'Nummer 51')$$,
  '54000', 'too_many_sites', 'an organization has at most 50 sites'
);

-- 4. Invitations: resend --------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');
insert into made select 'inv_a', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'resend-a@example.test', 'employee', 'Opnieuw A',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
select throws_ok(
  $$select public.rpc_resend_invitation((select id from made where label = 'inv_a'))$$,
  '54000', 'resend_too_soon', 'an invitation cannot be resent within a minute of the last mail'
);

reset role;
update public.invitations set last_sent_at = clock_timestamp() - interval '2 minutes',
  expires_at = clock_timestamp() + interval '1 day'
where id = (select id from made where label = 'inv_a');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');

select is(
  public.rpc_resend_invitation((select id from made where label = 'inv_a')),
  'resend-a@example.test',
  'a manager resends their own invitation and gets the e-mail to send to'
);
select ok(
  (select expires_at > clock_timestamp() + interval '6 days' and last_sent_at > clock_timestamp() - interval '1 minute'
   from public.invitations where id = (select id from made where label = 'inv_a')),
  'resending renews the expiry by 7 days and notes the time'
);
select lives_ok(
  $$select public.rpc_confirm_invitation_resent((select id from made where label = 'inv_a'))$$,
  'once the mail went out, the resend is confirmed (audited)'
);
select lives_ok(
  $$select public.rpc_confirm_invitation_resent((select id from made where label = 'inv_a'))$$,
  'confirming twice is harmless'
);
select pg_temp.login('00000000-0000-4000-8000-000000000807', '1 minute');
select throws_ok(
  $$select public.rpc_resend_invitation((select id from made where label = 'inv_a'))$$,
  '42501', 'not_authorized', 'a manager cannot resend someone else''s invitation'
);
select throws_ok(
  $$select public.rpc_confirm_invitation_resent((select id from made where label = 'inv_a'))$$,
  '42501', 'not_authorized', 'a manager cannot confirm a resend of someone else''s invitation'
);
select pg_temp.login('00000000-0000-4000-8000-000000000804', '1 minute');
select throws_ok(
  $$select public.rpc_resend_invitation((select id from made where label = 'inv_a'))$$,
  '42501', 'not_authorized', 'an employee cannot resend'
);
select pg_temp.login('00000000-0000-4000-8000-000000000803', '13 hours');
select throws_ok(
  $$select public.rpc_resend_invitation((select id from made where label = 'inv_a'))$$,
  '42501', 'not_authorized', 'stale MFA cannot resend'
);
select pg_temp.login('00000000-0000-4000-8000-000000000805', '1 minute');
select throws_ok(
  $$select public.rpc_resend_invitation((select id from made where label = 'inv_a'))$$,
  '42501', 'not_authorized', 'the owner of org B cannot resend an org A invitation'
);
select throws_ok(
  $$select public.rpc_resend_invitation(gen_random_uuid())$$,
  '42501', 'not_authorized', 'an unknown invitation is not authorized'
);

reset role;
update public.invitations set last_sent_at = clock_timestamp() - interval '2 minutes'
where id = (select id from made where label = 'inv_a');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select is(
  public.rpc_resend_invitation((select id from made where label = 'inv_a')),
  'resend-a@example.test',
  'an admin resends any invitation of the organization'
);
select lives_ok(
  $$select public.rpc_confirm_invitation_resent((select id from made where label = 'inv_a'))$$,
  'and confirms it'
);
select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');
select lives_ok(
  $$select public.rpc_revoke_invitation((select id from made where label = 'inv_a'))$$,
  'the manager revokes it'
);
reset role;
update public.invitations set last_sent_at = clock_timestamp() - interval '2 minutes'
where id = (select id from made where label = 'inv_a');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');
select throws_ok(
  $$select public.rpc_resend_invitation((select id from made where label = 'inv_a'))$$,
  '55000', 'invitation_not_open', 'a revoked invitation cannot be resent'
);

reset role;
select results_eq(
  $$select actor_user_id, metadata ? 'email' from public.audit_log
    where action = 'member.invitation_resent' and entity_id = (select id from made where label = 'inv_a') order by created_at$$,
  $$values ('00000000-0000-4000-8000-000000000803'::uuid, false), ('00000000-0000-4000-8000-000000000802', false)$$,
  'every confirmed resend is audited once, without the e-mail'
);

select pg_temp.login('00000000-0000-4000-8000-000000000801', '1 minute');
set local role authenticated;
insert into made select 'inv_b', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'resend-b@example.test', 'employee', 'Opnieuw B',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
reset role;
update public.invitations set last_sent_at = clock_timestamp() - interval '1 hour'
where id = (select id from made where label = 'inv_b');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000801', '1 minute');
select throws_ok(
  $$select public.rpc_confirm_invitation_resent((select id from made where label = 'inv_b'))$$,
  '55000', 'resend_not_pending', 'a resend can only be confirmed shortly after it happened'
);
reset role;
update public.invitations set last_sent_at = clock_timestamp() - interval '2 minutes'
where id = (select id from made where label = 'inv_b');
select pg_temp.login('00000000-0000-4000-8000-000000000801', '1 minute');
do $$
begin
  for i in 1..60 loop
    perform private.write_audit('10000000-0000-4000-8000-00000000080a', 'member.invitation_resent', 'invitation', null, '{}'::jsonb);
  end loop;
end;
$$;
set local role authenticated;
select throws_ok(
  $$select public.rpc_resend_invitation((select id from made where label = 'inv_b'))$$,
  '54000', 'resend_rate_limited', 'at most 60 resends per actor per hour'
);

-- 5. Existing logins: lookup, link, accept, decline ----------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
insert into made select 'inv_exists', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'Exists@Example.test', 'employee', 'Heeft al login',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
insert into made select 'inv_gone', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'gone@example.test', 'employee', 'Verwijderd',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
insert into made select 'inv_late', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'late@example.test', 'employee', 'Te laat',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
insert into made select 'inv_revoked', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'revoked-x@example.test', 'employee', 'Ingetrokken',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
insert into made select 'inv_accept', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'accept@example.test', 'employee', 'Aanvaardt',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
insert into made select 'inv_expacc', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'expacc@example.test', 'employee', 'Verloopt na koppelen',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
insert into made select 'inv_pendmgr', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000080a', 'pend-mgr@example.test', 'manager', 'Wordt manager',
  array['20000000-0000-4000-8000-0000000008a1']::uuid[]);
select lives_ok(
  $$select public.rpc_revoke_invitation((select id from made where label = 'inv_revoked'))$$,
  'an admin revokes an invitation whose e-mail already has a login'
);
reset role;
update public.invitations set created_at = clock_timestamp() - interval '10 days',
  expires_at = clock_timestamp() - interval '1 day'
where id = (select id from made where label = 'inv_late');
insert into made select 'emp_exists', employee_id from public.invitations
  where id = (select id from made where label = 'inv_exists');
insert into made select 'emp_pendmgr', employee_id from public.invitations
  where id = (select id from made where label = 'inv_pendmgr');

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select is(
  public.rpc_invited_auth_user_id((select id from made where label = 'inv_exists')),
  '00000000-0000-4000-8000-000000000820'::uuid,
  'service_role finds the existing auth user of an open invitation'
);
select is(
  public.rpc_invited_auth_user_id((select id from made where label = 'inv_b')),
  null::uuid, 'no auth user for the e-mail: null'
);
select is(
  public.rpc_invited_auth_user_id((select id from made where label = 'inv_gone')),
  null::uuid, 'a deleted auth user is not returned'
);
select is(
  public.rpc_invited_auth_user_id((select id from made where label = 'inv_late')),
  null::uuid, 'an expired invitation reveals nothing'
);
select is(
  public.rpc_invited_auth_user_id((select id from made where label = 'inv_revoked')),
  null::uuid, 'a revoked invitation reveals nothing'
);
select is(
  public.rpc_invited_auth_user_id(gen_random_uuid()),
  null::uuid, 'an unknown invitation reveals nothing'
);
select lives_ok(
  $$select public.rpc_link_invited_user((select id from made where label = 'inv_exists'), '00000000-0000-4000-8000-000000000820')$$,
  'the found user can be linked, so an existing login joins through the normal flow'
);
select lives_ok(
  $$select public.rpc_link_invited_user((select id from made where label = 'inv_accept'), '00000000-0000-4000-8000-000000000824')$$,
  'a second invitee is linked'
);
select lives_ok(
  $$select public.rpc_link_invited_user((select id from made where label = 'inv_expacc'), '00000000-0000-4000-8000-000000000825')$$,
  'a third invitee is linked'
);
select throws_ok(
  $$select private.invited_auth_user_id((select id from made where label = 'inv_exists'))$$,
  '42501', null, 'the private lookup is not executable by service_role'
);
reset role;
update public.invitations set created_at = clock_timestamp() - interval '10 days',
  expires_at = clock_timestamp() - interval '1 day'
where id = (select id from made where label = 'inv_expacc');

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000801', '1 minute');
select throws_ok(
  $$select public.rpc_invited_auth_user_id((select id from made where label = 'inv_exists'))$$,
  '42501', null, 'authenticated cannot look up auth users'
);
reset role;
set local role anon;
select throws_ok(
  $$select public.rpc_invited_auth_user_id(gen_random_uuid())$$,
  '42501', null, 'anon cannot look up auth users'
);
reset role;

-- The invitee decides for themselves (a login that already belongs elsewhere is not auto-accepted).
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000820');
select results_eq(
  $$select organization_name, role from public.rpc_my_pending_invitations()$$,
  $$values ('Onboarding Org A'::text, 'employee'::text)$$,
  'an invited login sees what waits for it'
);
select pg_temp.login('00000000-0000-4000-8000-000000000807', '1 minute');
select throws_ok(
  $$select public.rpc_accept_invitation((select id from made where label = 'inv_exists'))$$,
  '55000', 'invitation_not_open', 'nobody else can accept someone''s invitation'
);
select throws_ok(
  $$select public.rpc_decline_invitation((select id from made where label = 'inv_exists'))$$,
  '55000', 'invitation_not_open', 'nobody else can decline someone''s invitation'
);
select pg_temp.login('00000000-0000-4000-8000-000000000825');
select throws_ok(
  $$select public.rpc_accept_invitation((select id from made where label = 'inv_expacc'))$$,
  '55000', 'invitation_not_open', 'an expired invitation cannot be accepted'
);
select is(
  (select count(*) from public.rpc_my_pending_invitations()),
  0::bigint, 'an expired invitation is not listed'
);
select pg_temp.login('00000000-0000-4000-8000-000000000824');
select is(
  public.rpc_accept_invitation((select id from made where label = 'inv_accept')),
  (select membership_id from public.invitations where id = (select id from made where label = 'inv_accept')),
  'the invitee accepts one invitation and gets the membership id'
);
select results_eq(
  $$select m.status, i.status from public.memberships as m join public.invitations as i on i.membership_id = m.id
    where m.user_id = '00000000-0000-4000-8000-000000000824'$$,
  $$values ('active'::text, 'accepted'::text)$$,
  'the membership is active and the invitation accepted'
);
select pg_temp.login('00000000-0000-4000-8000-000000000802', '1 minute');
select throws_ok(
  $$select public.rpc_sign_out_everywhere((select id from made where label = 'emp_exists'))$$,
  '42501', 'not_authorized', 'someone who has not accepted yet cannot be signed out by this organization'
);
select pg_temp.login('00000000-0000-4000-8000-000000000803', '1 minute');
select throws_ok(
  $$select public.rpc_update_employee((select id from made where label = 'emp_pendmgr'), 'X', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '42501', 'not_authorized', 'a manager cannot edit someone invited as manager'
);
select pg_temp.login('00000000-0000-4000-8000-000000000820');
select lives_ok(
  $$select public.rpc_decline_invitation((select id from made where label = 'inv_exists'))$$,
  'the invitee declines'
);
reset role;
select results_eq(
  $$select i.status, i.membership_id, e.user_id,
      (select count(*) from public.memberships where user_id = '00000000-0000-4000-8000-000000000820')
    from public.invitations as i join public.employees as e on e.id = i.employee_id
    where i.id = (select id from made where label = 'inv_exists')$$,
  $$values ('revoked'::text, null::uuid, null::uuid, 0::bigint)$$,
  'declining closes the invitation, the login link and the invited membership'
);
select results_eq(
  $$select actor_user_id, metadata ->> 'cause' from public.audit_log
    where action = 'member.invitation_revoked' and entity_id = (select id from made where label = 'inv_exists')$$,
  $$values ('00000000-0000-4000-8000-000000000820'::uuid, 'declined'::text)$$,
  'a decline is audited with the invitee as actor'
);

-- At most 60 invitations, and 60 edits, per actor per hour.
select pg_temp.login('00000000-0000-4000-8000-000000000801', '1 minute');
do $$
begin
  for i in 1..60 loop
    perform private.write_audit('10000000-0000-4000-8000-00000000080a', 'member.invited', 'invitation', null, '{}'::jsonb);
    perform private.write_audit('10000000-0000-4000-8000-00000000080a', 'employee.updated', 'employee', null, '{}'::jsonb);
  end loop;
end;
$$;
set local role authenticated;
select throws_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000080a', 'capped@example.test', 'employee', 'Te veel',
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '54000', 'invite_rate_limited', 'at most 60 invitations per actor per hour'
);
select throws_ok(
  $$select public.rpc_update_employee('40000000-0000-4000-8000-000000000804', 'Onb employee 4', null,
    array['20000000-0000-4000-8000-0000000008a1']::uuid[])$$,
  '54000', 'update_rate_limited', 'at most 60 employee edits per actor per hour'
);
reset role;

-- 6. Operator: MFA reset ----------------------------------------------------------------------------

-- Drop the sessions that pg_temp.login made for these users so the counts below are exact.
delete from auth.sessions
where user_id in ('00000000-0000-4000-8000-000000000804', '00000000-0000-4000-8000-000000000805');
insert into auth.sessions (id, user_id) values
  ('50000000-0000-4000-8000-000000000841', '00000000-0000-4000-8000-000000000804'),
  ('50000000-0000-4000-8000-000000000842', '00000000-0000-4000-8000-000000000804'),
  ('50000000-0000-4000-8000-000000000843', '00000000-0000-4000-8000-000000000805');
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values
  ('60000000-0000-4000-8000-000000000851', '00000000-0000-4000-8000-000000000804', 'totp', 'verified', now(), now()),
  ('60000000-0000-4000-8000-000000000852', '00000000-0000-4000-8000-000000000804', 'totp', 'unverified', now(), now()),
  ('60000000-0000-4000-8000-000000000853', '00000000-0000-4000-8000-000000000805', 'totp', 'verified', now(), now());
-- login() left a fixture session for this membership-less login; the reset counts sessions.
delete from auth.sessions where user_id = '00000000-0000-4000-8000-000000000820';

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select results_eq(
  $$select user_id, factor_count, roles from public.rpc_admin_mfa_reset_info('  ONB-U4@example.test ')$$,
  $$values ('00000000-0000-4000-8000-000000000804'::uuid, 2, array['employee']::text[])$$,
  'the operator sees the login, its factors and membership roles (no names)'
);
select is(
  (select count(*) from public.rpc_admin_mfa_reset_info('nobody@example.test')),
  0::bigint, 'an unknown e-mail gives no row'
);
select throws_ok(
  $$select * from public.rpc_admin_reset_mfa(gen_random_uuid())$$,
  '22023', 'invalid_input', 'an unknown login is refused'
);
select results_eq(
  $$select * from public.rpc_admin_reset_mfa('00000000-0000-4000-8000-000000000804')$$,
  $$values (2, 2, 1)$$,
  'one transaction removes the factors, ends the sessions and audits the one organization'
);
select results_eq(
  $$select * from public.rpc_admin_reset_mfa('00000000-0000-4000-8000-000000000820')$$,
  $$values (0, 0, 0)$$,
  'a login without memberships is reset without audit rows'
);
reset role;
select results_eq(
  $$select
      (select count(*) from auth.mfa_factors where user_id = '00000000-0000-4000-8000-000000000804'),
      (select count(*) from auth.sessions where user_id = '00000000-0000-4000-8000-000000000804'),
      (select count(*) from auth.mfa_factors where user_id = '00000000-0000-4000-8000-000000000805'),
      (select count(*) from auth.sessions where user_id = '00000000-0000-4000-8000-000000000805')$$,
  $$values (0::bigint, 0::bigint, 1::bigint, 1::bigint)$$,
  'only that login lost its factors and sessions'
);
select results_eq(
  $$select organization_id, actor_user_id, entity, metadata from public.audit_log where action = 'auth.mfa_reset'$$,
  $$values ('10000000-0000-4000-8000-00000000080a'::uuid, null::uuid, 'membership'::text,
    '{"factors_removed": 2, "sessions_revoked": 2}'::jsonb)$$,
  'the reset is audited once per organization of the login, with counts only'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000801', '1 minute');
select throws_ok(
  $$select * from public.rpc_admin_mfa_reset_info('onb-u4@example.test')$$,
  '42501', null, 'authenticated cannot use the operator lookup'
);
select throws_ok(
  $$select * from public.rpc_admin_reset_mfa('00000000-0000-4000-8000-000000000804')$$,
  '42501', null, 'authenticated cannot reset MFA'
);
reset role;
set local role anon;
select throws_ok(
  $$select * from public.rpc_admin_reset_mfa('00000000-0000-4000-8000-000000000804')$$,
  '42501', null, 'anon cannot reset MFA'
);
reset role;

select finish();
rollback;
