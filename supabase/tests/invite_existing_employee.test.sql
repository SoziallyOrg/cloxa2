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

select plan(52);

-- Fixtures (rolled back). Org A: owner u1, admin u2, manager u3 (manages A1),
-- manager u4 (manages A2), employee u6 (has a login, works on A1), suspended
-- member u9; u7, u8, u10, u11, u12 are people with a login who are invited
-- (they have no membership in A). Org B: owner u5 with site B1.
-- Kiosk-only people (no login): e10 (A1), e11 (A2), e12 left, e13 inactive,
-- e14 anonymised, e15, e16, e17, e18, e22 (A1), e21 (A1 and the inactive A3).
-- Org B: e20 (B1).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000020' || lpad(n::text, 2, '0'))::uuid, 'ex-u' || n || '@example.test'
from generate_series(1, 12) as n;

insert into public.organizations (id, name, timezone) values
  ('10000000-0000-4000-8000-00000000200a', 'Existing Org A', 'Europe/Brussels'),
  ('10000000-0000-4000-8000-00000000200b', 'Existing Org B', 'Europe/Brussels');

insert into public.sites (id, organization_id, name, active) values
  ('20000000-0000-4000-8000-0000000020a1', '10000000-0000-4000-8000-00000000200a', 'Site A1', true),
  ('20000000-0000-4000-8000-0000000020a2', '10000000-0000-4000-8000-00000000200a', 'Site A2', true),
  ('20000000-0000-4000-8000-0000000020a3', '10000000-0000-4000-8000-00000000200a', 'Site A3', false),
  ('20000000-0000-4000-8000-0000000020b1', '10000000-0000-4000-8000-00000000200b', 'Site B1', true);

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000002001', '10000000-0000-4000-8000-00000000200a', '00000000-0000-4000-8000-000000002001', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000002002', '10000000-0000-4000-8000-00000000200a', '00000000-0000-4000-8000-000000002002', 'admin', 'active'),
  ('30000000-0000-4000-8000-000000002003', '10000000-0000-4000-8000-00000000200a', '00000000-0000-4000-8000-000000002003', 'manager', 'active'),
  ('30000000-0000-4000-8000-000000002004', '10000000-0000-4000-8000-00000000200a', '00000000-0000-4000-8000-000000002004', 'manager', 'active'),
  ('30000000-0000-4000-8000-000000002005', '10000000-0000-4000-8000-00000000200b', '00000000-0000-4000-8000-000000002005', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000002006', '10000000-0000-4000-8000-00000000200a', '00000000-0000-4000-8000-000000002006', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000002009', '10000000-0000-4000-8000-00000000200a', '00000000-0000-4000-8000-000000002009', 'employee', 'suspended');

-- Managed sites: u3 manages A1, u4 manages A2.
insert into public.site_assignments (organization_id, site_id, membership_id) values
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '30000000-0000-4000-8000-000000002003'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a2', '30000000-0000-4000-8000-000000002004');

insert into public.employees (id, organization_id, user_id, display_name, employee_code, statute, active, left_at, anonymised_at) values
  ('40000000-0000-4000-8000-000000002006', '10000000-0000-4000-8000-00000000200a', '00000000-0000-4000-8000-000000002006', 'Met login', 'X-06', 'bediende', true, null, null),
  ('40000000-0000-4000-8000-000000002010', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Een', 'K-10', 'student', true, null, null),
  ('40000000-0000-4000-8000-000000002011', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Twee', 'K-11', 'bediende', true, null, null),
  ('40000000-0000-4000-8000-000000002012', '10000000-0000-4000-8000-00000000200a', null, 'Vertrokken', null, 'bediende', false, current_date - 1, null),
  ('40000000-0000-4000-8000-000000002013', '10000000-0000-4000-8000-00000000200a', null, 'Niet actief', null, 'bediende', false, null, null),
  ('40000000-0000-4000-8000-000000002014', '10000000-0000-4000-8000-00000000200a', null, 'Anoniem', null, 'bediende', false, current_date - 1, now()),
  ('40000000-0000-4000-8000-000000002015', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Vijftien', 'K-15', 'flexi', true, null, null),
  ('40000000-0000-4000-8000-000000002016', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Zestien', 'K-16', 'bediende', true, null, null),
  ('40000000-0000-4000-8000-000000002017', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Zeventien', 'K-17', 'bediende', true, null, null),
  ('40000000-0000-4000-8000-000000002018', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Achttien', 'K-18', 'bediende', true, null, null),
  ('40000000-0000-4000-8000-000000002020', '10000000-0000-4000-8000-00000000200b', null, 'Kiosk Org B', 'K-20', 'bediende', true, null, null),
  ('40000000-0000-4000-8000-000000002021', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Eenentwintig', 'K-21', 'bediende', true, null, null),
  ('40000000-0000-4000-8000-000000002022', '10000000-0000-4000-8000-00000000200a', null, 'Kiosk Tweeentwintig', 'K-22', 'bediende', true, null, null);

insert into public.site_assignments (organization_id, site_id, employee_id) values
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002006'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002010'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a2', '40000000-0000-4000-8000-000000002011'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002015'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002016'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002017'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002018'),
  ('10000000-0000-4000-8000-00000000200b', '20000000-0000-4000-8000-0000000020b1', '40000000-0000-4000-8000-000000002020'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002021'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a3', '40000000-0000-4000-8000-000000002021'),
  ('10000000-0000-4000-8000-00000000200a', '20000000-0000-4000-8000-0000000020a1', '40000000-0000-4000-8000-000000002022');

create temporary table inv (label text, id uuid) on commit drop;
grant select, insert on inv to authenticated, service_role;
create temporary table counts (label text, n bigint) on commit drop;
insert into counts select 'employees', count(*) from public.employees
  where organization_id = '10000000-0000-4000-8000-00000000200a';

-- 1. Refusals ---------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001');
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002010', 'kiosk@example.test')$$,
  '42501', 'not_authorized', 'an owner without fresh MFA cannot invite'
);
select pg_temp.login('00000000-0000-4000-8000-000000002006', '1 minute');
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002010', 'kiosk@example.test')$$,
  '42501', 'not_authorized', 'an employee cannot invite'
);

select pg_temp.login('00000000-0000-4000-8000-000000002003', '1 minute');
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002011', 'kiosk@example.test')$$,
  '42501', 'not_authorized', 'a manager cannot invite someone outside their sites'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002020', 'kiosk@example.test')$$,
  '42501', 'not_authorized', 'a manager cannot invite an employee of another organization'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-0000000020ff', 'kiosk@example.test')$$,
  '42501', 'not_authorized', 'an unknown employee is refused like any other'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002010', 'kiosk@example.test', 'manager')$$,
  '42501', 'role_not_allowed', 'a manager invites employees only'
);

select pg_temp.login('00000000-0000-4000-8000-000000002005', '1 minute');
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002010', 'kiosk@example.test')$$,
  '42501', 'not_authorized', 'the owner of another organization cannot invite our employee'
);

select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002010', 'kiosk@example.test', 'owner')$$,
  '22023', 'invalid_role', 'ownership is never handed out by invitation'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002010', 'not-an-email')$$,
  '22023', 'invalid_email', 'the address must look like an e-mail address'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002006', 'kiosk@example.test')$$,
  '55000', 'employee_has_login', 'a record that already has a login is refused'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002012', 'kiosk@example.test')$$,
  '55000', 'employee_left', 'someone who left is refused'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002013', 'kiosk@example.test')$$,
  '22023', 'employee_inactive', 'an inactive record is refused'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002014', 'kiosk@example.test')$$,
  '22023', 'employee_anonymised', 'an anonymised record is refused'
);

-- 2. A manager invites a kiosk-only person on their site -----------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000002003', '1 minute');
insert into inv select 'e10', public.rpc_invite_existing_employee(
  '40000000-0000-4000-8000-000000002010', '  Kiosk-E10@Example.TEST ');
reset role;

select ok((select id is not null from inv where label = 'e10'), 'a manager invites a kiosk-only person on their site');
select results_eq(
  $$select email, role, status, invited_by, user_id, employee_id, site_ids, for_existing_employee
    from public.invitations where id = (select id from inv where label = 'e10')$$,
  $$values ('kiosk-e10@example.test'::text, 'employee'::text, 'pending'::text,
    '00000000-0000-4000-8000-000000002003'::uuid, null::uuid, '40000000-0000-4000-8000-000000002010'::uuid,
    array['20000000-0000-4000-8000-0000000020a1']::uuid[], true)$$,
  'the invitation is bound to the existing record, marked, with the record''s own sites'
);
select results_eq(
  $$select display_name, employee_code, statute, user_id, active, left_at from public.employees
    where id = '40000000-0000-4000-8000-000000002010'$$,
  $$values ('Kiosk Een'::text, 'K-10'::text, 'student'::text, null::uuid, true, null::date)$$,
  'name, code and statute of the record are kept'
);
select is(
  (select count(*) from public.employees where organization_id = '10000000-0000-4000-8000-00000000200a'),
  (select n from counts where label = 'employees'),
  'no new employee row was made'
);
select results_eq(
  $$select site_id from public.site_assignments where employee_id = '40000000-0000-4000-8000-000000002010'$$,
  $$values ('20000000-0000-4000-8000-0000000020a1'::uuid)$$,
  'the site assignments are untouched'
);
select results_eq(
  $$select actor_user_id, entity, entity_id, metadata
    from public.audit_log where action = 'member.invited'
      and entity_id = (select id from inv where label = 'e10')$$,
  $$values ('00000000-0000-4000-8000-000000002003'::uuid, 'invitation',
    (select id from inv where label = 'e10'),
    '{"employee_id": "40000000-0000-4000-8000-000000002010", "role": "employee",
      "site_ids": ["20000000-0000-4000-8000-0000000020a1"], "existing": true}'::jsonb)$$,
  'the invitation is audited as one for an existing person'
);

-- 3. Open invitation, e-mail rules ---------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002010', 'other-e10@example.test')$$,
  '23505', 'employee_already_invited', 'a person with an open invitation gets no second one'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002011', 'kiosk-e10@example.test')$$,
  '23505', 'already_invited', 'an address with an open invitation cannot be used for someone else'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002011', 'ex-u6@example.test')$$,
  '23505', 'already_member', 'a member of the organization cannot be invited onto another record'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002011', 'ex-u9@example.test')$$,
  '23505', 'already_member_suspended', 'someone who left is pointed to "Terug in dienst"'
);

-- A normal invitation is not marked and still takes the person out of service when revoked.
insert into inv select 'normal', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000200a', 'normal@example.test', 'employee', 'Nieuw Persoon',
  array['20000000-0000-4000-8000-0000000020a1']::uuid[]);
select is(
  (select for_existing_employee from public.invitations where id = (select id from inv where label = 'normal')),
  false, 'an invitation made with a new record is not marked'
);
select lives_ok(
  $$select public.rpc_revoke_invitation((select id from inv where label = 'normal'))$$,
  'the owner revokes it'
);
reset role;
select results_eq(
  $$select active, left_at is not null from public.employees
    where id = (select employee_id from public.invitations where id = (select id from inv where label = 'normal'))$$,
  $$values (false, true)$$,
  'revoking a normal invitation still takes the new record out of service'
);

-- 4. Decline leaves the person in service -------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
insert into inv select 'e15', public.rpc_invite_existing_employee(
  '40000000-0000-4000-8000-000000002015', 'ex-u7@example.test');
reset role;

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select lives_ok(
  $$select public.rpc_link_invited_user((select id from inv where label = 'e15'), '00000000-0000-4000-8000-000000002007')$$,
  'the invited login is linked to the same record'
);
reset role;

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002007');
select lives_ok(
  $$select public.rpc_decline_invitation((select id from inv where label = 'e15'))$$,
  'the invitee declines'
);
reset role;
select results_eq(
  $$select active, left_at, user_id from public.employees where id = '40000000-0000-4000-8000-000000002015'$$,
  $$values (true, null::date, null::uuid)$$,
  'a decline leaves the existing person in service and unlinks the login'
);
select is(
  (select count(*) from public.memberships
    where organization_id = '10000000-0000-4000-8000-00000000200a' and user_id = '00000000-0000-4000-8000-000000002007'),
  0::bigint, 'the unused membership is gone'
);
select is(
  (select metadata ->> 'cause' from public.audit_log
    where action = 'member.invitation_revoked' and entity_id = (select id from inv where label = 'e15')),
  'declined', 'the decline is audited'
);

-- 5. Expiry leaves the person in service --------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
insert into inv select 'e16', public.rpc_invite_existing_employee(
  '40000000-0000-4000-8000-000000002016', 'ex-u8@example.test');
insert into inv select 'e17', public.rpc_invite_existing_employee(
  '40000000-0000-4000-8000-000000002017', 'pending-e17@example.test');
reset role;

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select lives_ok(
  $$select public.rpc_link_invited_user((select id from inv where label = 'e16'), '00000000-0000-4000-8000-000000002008')$$,
  'a second invitation is linked'
);
reset role;

update public.invitations set expires_at = created_at + interval '1 microsecond'
where id in (select id from inv where label in ('e16', 'e17'));

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
select lives_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002016', 'second-e16@example.test')$$,
  'an expired (linked) invitation of the person no longer blocks a new one'
);
select lives_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002017', 'second-e17@example.test')$$,
  'an expired (pending) invitation of the person no longer blocks a new one'
);
reset role;
select results_eq(
  $$select employee.id, employee.active, employee.left_at, employee.user_id
    from public.employees as employee
    where employee.id in ('40000000-0000-4000-8000-000000002016', '40000000-0000-4000-8000-000000002017')
    order by employee.id$$,
  $$values ('40000000-0000-4000-8000-000000002016'::uuid, true, null::date, null::uuid),
    ('40000000-0000-4000-8000-000000002017'::uuid, true, null::date, null::uuid)$$,
  'closing the expired invitations left both people in service and unlinked'
);
select results_eq(
  $$select
    (select status from public.invitations where id = (select id from inv where label = 'e16')),
    (select count(*) from public.memberships
      where organization_id = '10000000-0000-4000-8000-00000000200a' and user_id = '00000000-0000-4000-8000-000000002008')$$,
  $$values ('revoked'::text, 0::bigint)$$,
  'the expired invitation is closed and its unused membership removed'
);
select is(
  (select count(*) from public.invitations
    where employee_id = '40000000-0000-4000-8000-000000002016' and status in ('pending', 'linked')),
  1::bigint, 'the person has exactly one open invitation again'
);

-- 5b. An expired marked invitation, and an expired normal one -------------------------------------

-- Someone else's invite_member may reuse the address of an expired marked invitation:
-- closing that one leaves the existing person in service.
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
insert into inv select 'e22', public.rpc_invite_existing_employee(
  '40000000-0000-4000-8000-000000002022', 'reuse-e22@example.test');
reset role;
update public.invitations set expires_at = created_at + interval '1 microsecond'
where id = (select id from inv where label = 'e22');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
insert into inv select 'reuse', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000200a', 'reuse-e22@example.test', 'employee', 'Andere Persoon',
  array['20000000-0000-4000-8000-0000000020a1']::uuid[]);
reset role;
select results_eq(
  $$select e.active, e.left_at, i.status from public.employees as e, public.invitations as i
    where e.id = '40000000-0000-4000-8000-000000002022' and i.id = (select id from inv where label = 'e22')$$,
  $$values (true, null::date, 'revoked'::text)$$,
  'a new invite for the address of an expired marked invitation leaves the existing person in service'
);

-- An expired NORMAL invitation of a person is marked before it is closed, so taking
-- the record over does not take the person out of service.
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
insert into inv select 'normal-exp', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000200a', 'normal-exp@example.test', 'employee', 'Eerst Normaal',
  array['20000000-0000-4000-8000-0000000020a1']::uuid[]);
reset role;
update public.invitations set expires_at = created_at + interval '1 microsecond'
where id = (select id from inv where label = 'normal-exp');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002001', '1 minute');
insert into inv select 'after-normal', public.rpc_invite_existing_employee(
  (select employee_id from public.invitations where id = (select id from inv where label = 'normal-exp')),
  'after-normal@example.test');
reset role;
select results_eq(
  $$select e.active, e.left_at, old.status, old.for_existing_employee
    from public.invitations as old
    join public.employees as e on e.id = old.employee_id
    where old.id = (select id from inv where label = 'normal-exp')$$,
  $$values (true, null::date, 'revoked'::text, true)$$,
  'the expired normal invitation is marked and closed, and the person stays in service'
);

-- 6. Revoke leaves the person in service --------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002003', '1 minute');
insert into inv select 'e18', public.rpc_invite_existing_employee(
  '40000000-0000-4000-8000-000000002018', 'revoke-e18@example.test');
select lives_ok(
  $$select public.rpc_revoke_invitation((select id from inv where label = 'e18'))$$,
  'a manager revokes their own invitation'
);
reset role;
select results_eq(
  $$select e.active, e.left_at, i.status from public.employees as e, public.invitations as i
    where e.id = '40000000-0000-4000-8000-000000002018' and i.id = (select id from inv where label = 'e18')$$,
  $$values (true, null::date, 'revoked'::text)$$,
  'a revoke leaves the existing person in service'
);

-- 7. Linking re-checks the record ---------------------------------------------------------------

insert into public.invitations (organization_id, email, role, employee_id, site_ids, invited_by, for_existing_employee) values
  ('10000000-0000-4000-8000-00000000200a', 'ex-u10@example.test', 'employee', '40000000-0000-4000-8000-000000002012', '{}', '00000000-0000-4000-8000-000000002001', true),
  ('10000000-0000-4000-8000-00000000200a', 'ex-u11@example.test', 'employee', '40000000-0000-4000-8000-000000002013', '{}', '00000000-0000-4000-8000-000000002001', true),
  ('10000000-0000-4000-8000-00000000200a', 'ex-u12@example.test', 'employee', '40000000-0000-4000-8000-000000002014', '{}', '00000000-0000-4000-8000-000000002001', true);
insert into inv select 'ex-u10', id from public.invitations where email = 'ex-u10@example.test';
insert into inv select 'ex-u11', id from public.invitations where email = 'ex-u11@example.test';
insert into inv select 'ex-u12', id from public.invitations where email = 'ex-u12@example.test';

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select throws_ok(
  $$select public.rpc_link_invited_user((select id from inv where label = 'ex-u10'), '00000000-0000-4000-8000-000000002010')$$,
  '55000', 'employee_unavailable', 'a login is not linked to someone who left in the meantime'
);
select throws_ok(
  $$select public.rpc_link_invited_user((select id from inv where label = 'ex-u11'), '00000000-0000-4000-8000-000000002011')$$,
  '55000', 'employee_unavailable', 'nor to an inactive record'
);
select throws_ok(
  $$select public.rpc_link_invited_user((select id from inv where label = 'ex-u12'), '00000000-0000-4000-8000-000000002012')$$,
  '55000', 'employee_unavailable', 'nor to an anonymised record'
);
reset role;
select is(
  (select count(*) from public.memberships
    where organization_id = '10000000-0000-4000-8000-00000000200a'
      and user_id in ('00000000-0000-4000-8000-000000002010', '00000000-0000-4000-8000-000000002011', '00000000-0000-4000-8000-000000002012')),
  0::bigint, 'the refused links left no membership behind'
);

-- 8. Role and sites of the record ------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002002', '1 minute');
select lives_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002021', 'manager-e21@example.test', 'manager')$$,
  'an admin invites a kiosk-only person as manager'
);
reset role;
select results_eq(
  $$select role, site_ids from public.invitations where email = 'manager-e21@example.test'$$,
  $$values ('manager'::text, array['20000000-0000-4000-8000-0000000020a1']::uuid[])$$,
  'the invitation carries the record''s active sites only'
);

-- 9. Cross-tenant and privileges ------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002005', '1 minute');
select is(
  (select count(*) from public.invitations where organization_id = '10000000-0000-4000-8000-00000000200a'),
  0::bigint, 'the other organization''s owner sees none of these invitations'
);
reset role;

select ok(
  not pg_catalog.has_function_privilege('anon', 'public.rpc_invite_existing_employee(uuid,text,text)', 'execute'),
  'anon cannot execute the wrapper'
);
select ok(
  pg_catalog.has_function_privilege('authenticated', 'public.rpc_invite_existing_employee(uuid,text,text)', 'execute'),
  'authenticated executes the wrapper'
);
select ok(
  not pg_catalog.has_function_privilege('authenticated', 'private.invite_existing_employee(uuid,text,text)', 'execute')
    and not pg_catalog.has_function_privilege('service_role', 'public.rpc_invite_existing_employee(uuid,text,text)', 'execute'),
  'the private function and service_role stay closed'
);

-- 10. At most 60 invitations per actor per hour (counted with invite_member) ------------------------

select pg_temp.login('00000000-0000-4000-8000-000000002004', '1 minute');
do $$
begin
  for i in 1..60 loop
    perform private.write_audit('10000000-0000-4000-8000-00000000200a', 'member.invited', 'invitation', null, '{}'::jsonb);
  end loop;
end;
$$;
set local role authenticated;
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-000000002011', 'capped@example.test')$$,
  '54000', 'invite_rate_limited', 'at most 60 invitations per actor per hour'
);
reset role;

select * from finish();
rollback;
