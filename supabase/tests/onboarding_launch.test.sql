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

select plan(33);

-- Fixtures (rolled back). Org A: owner u1, site A1. Org B: owner u2, where u6 works.
-- u3-u7 are logins of people who are invited into A.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000280' || n)::uuid, 'launch-u' || n || '@example.test'
from generate_series(1, 7) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000280a', 'Launch Org A'),
  ('10000000-0000-4000-8000-00000000280b', 'Launch Org B');
insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000028a1', '10000000-0000-4000-8000-00000000280a', 'Site A1');
insert into public.memberships (organization_id, user_id, role, status) values
  ('10000000-0000-4000-8000-00000000280a', '00000000-0000-4000-8000-000000002801', 'owner', 'active'),
  ('10000000-0000-4000-8000-00000000280b', '00000000-0000-4000-8000-000000002802', 'owner', 'active'),
  ('10000000-0000-4000-8000-00000000280b', '00000000-0000-4000-8000-000000002806', 'employee', 'active');

create temporary table inv (label text, id uuid) on commit drop;
grant select, insert on inv to authenticated, service_role;

-- The employee row of a labelled invitation.
create function pg_temp.person(p_label text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select invitation.employee_id from public.invitations as invitation
  where invitation.id = (select made.id from pg_temp.inv as made where made.label = p_label);
$$;

-- 1. The employee code of someone who never joined ----------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
insert into inv select 'typo', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000280a', 'launch-typo@example.test', 'employee', 'An Typfout',
  array['20000000-0000-4000-8000-0000000028a1']::uuid[], 'L-001');
insert into inv select 'worked', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000280a', 'launch-worked@example.test', 'employee', 'Bo Werkte',
  array['20000000-0000-4000-8000-0000000028a1']::uuid[], 'L-002');
select throws_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000280a', 'launch-right@example.test', 'employee', 'An Juist',
    array['20000000-0000-4000-8000-0000000028a1']::uuid[], 'L-001')$$,
  '23505', 'employee_code_in_use', 'a code in use is named as such when inviting'
);
select lives_ok(
  $$select public.rpc_revoke_invitation((select id from inv where label = 'typo'))$$,
  'the invitation to the wrong address is withdrawn'
);
reset role;
select results_eq(
  $$select employee_code, active, left_at is not null from public.employees where id = pg_temp.person('typo')$$,
  $$values (null::text, false, true)$$,
  'the person who never joined no longer holds the code'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select lives_ok(
  $$insert into inv select 'right', public.rpc_invite_member(
    '10000000-0000-4000-8000-00000000280a', 'launch-right@example.test', 'employee', 'An Juist',
    array['20000000-0000-4000-8000-0000000028a1']::uuid[], 'L-001')$$,
  'inviting again with the same code works'
);
reset role;
select is(
  (select employee_code from public.employees where id = pg_temp.person('right')),
  'L-001', 'the new record has the code'
);

-- Someone invited can already clock on the kiosk: a code with hours on it stays with them.
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
values
  ('10000000-0000-4000-8000-00000000280a', '20000000-0000-4000-8000-0000000028a1', pg_temp.person('worked'),
    'clock_in', now() - interval '3 hours', 'correction', '00000000-0000-4000-8000-000000002801', gen_random_uuid()),
  ('10000000-0000-4000-8000-00000000280a', '20000000-0000-4000-8000-0000000028a1', pg_temp.person('worked'),
    'clock_out', now() - interval '2 hours', 'correction', '00000000-0000-4000-8000-000000002801', gen_random_uuid());
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select lives_ok(
  $$select public.rpc_revoke_invitation((select id from inv where label = 'worked'))$$,
  'an invitation of someone with registered hours is withdrawn'
);
reset role;
select is(
  (select employee_code from public.employees where id = pg_temp.person('worked')),
  'L-002', 'a code with registered hours is kept'
);

-- 2. Out of service before accepting --------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
insert into inv select 'u' || n, public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000280a', 'launch-u' || n || '@example.test', 'employee', 'Persoon ' || n,
  array['20000000-0000-4000-8000-0000000028a1']::uuid[])
from generate_series(3, 7) as n;
reset role;
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select lives_ok(
  $$select public.rpc_link_invited_user((select id from inv where label = 'u' || n),
      ('00000000-0000-4000-8000-00000000280' || n)::uuid)
    from generate_series(3, 7) as n$$,
  'the invited logins are linked'
);
reset role;

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select is(
  public.rpc_offboard_employee(pg_temp.person('u3'), (now() at time zone 'Europe/Brussels')::date - 2),
  (now() at time zone 'Europe/Brussels')::date - 2,
  'someone who never accepted is taken out of service, with an earlier last day'
);
reset role;
select results_eq(
  $$select i.status, i.membership_id, e.user_id, e.active, e.left_at,
      (select count(*) from public.memberships where user_id = '00000000-0000-4000-8000-000000002803')
    from public.invitations as i join public.employees as e on e.id = i.employee_id
    where i.id = (select id from inv where label = 'u3')$$,
  $$values ('revoked'::text, null::uuid, null::uuid, false, (now() at time zone 'Europe/Brussels')::date - 2, 0::bigint)$$,
  'the invitation is closed, the login unlinked and the unused membership gone'
);
select is(
  (select metadata ->> 'cause' from public.audit_log
    where action = 'member.invitation_revoked' and entity_id = (select id from inv where label = 'u3')),
  'offboarded', 'the audit row says why the invitation closed'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002803');
select is(
  public.rpc_has_leaver_records(), false, 'a login that never accepted has no records to download'
);
select throws_ok(
  $$select public.rpc_my_data_export()$$,
  '42501', 'not_authorized', 'and cannot export them either'
);
select is(
  (select count(*) from public.rpc_accept_membership()), 0::bigint, 'and has nothing left to accept'
);
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select lives_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000280a', 'launch-u3@example.test', 'employee', 'Persoon 3 opnieuw',
    array['20000000-0000-4000-8000-0000000028a1']::uuid[])$$,
  'the address can be invited again'
);
reset role;

-- What the previous release left behind: suspended, with the invitation still open.
update public.memberships set status = 'suspended'
where user_id = '00000000-0000-4000-8000-000000002804';
update public.employees set active = false, left_at = (now() at time zone 'Europe/Brussels')::date
where id = pg_temp.person('u4');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select lives_ok(
  $$select public.rpc_revoke_invitation((select id from inv where label = 'u4'))$$,
  'an invitation of someone already out of service is withdrawn'
);
reset role;
select is(
  (select count(*) from public.memberships where user_id = '00000000-0000-4000-8000-000000002804'),
  0::bigint, 'the suspended membership that was never active goes with it'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select lives_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000280a', 'launch-u4@example.test', 'employee', 'Persoon 4 opnieuw',
    array['20000000-0000-4000-8000-0000000028a1']::uuid[])$$,
  'the address is not locked out'
);

-- 3. Retention and the logins of people who never joined --------------------------------------------

select lives_ok(
  $$select public.rpc_revoke_invitation(id) from inv where label in ('u5', 'u6', 'u7')$$,
  'three linked invitations are withdrawn'
);
reset role;
-- u7 was invited again later and works in A on another record; u6 works in B; u5 nowhere.
insert into public.memberships (organization_id, user_id, role, status) values
  ('10000000-0000-4000-8000-00000000280a', '00000000-0000-4000-8000-000000002807', 'employee', 'active');
insert into public.employees (organization_id, user_id, display_name) values
  ('10000000-0000-4000-8000-00000000280a', '00000000-0000-4000-8000-000000002807', 'Persoon 7 werkt');
update public.employees set left_at = (current_date - interval '6 years')::date
where id in (pg_temp.person('u5'), pg_temp.person('u6'), pg_temp.person('u7'));

select is(
  (private.run_retention() ->> 'employees_anonymised')::integer, 3, 'retention anonymises the three old records'
);
select is(
  (select count(*) from auth.users where id = '00000000-0000-4000-8000-000000002805'),
  0::bigint, 'the login of someone who never joined is deleted'
);
select results_eq(
  $$select (select count(*) from auth.users where id = member.user_id), member.organization_id, member.status
    from public.memberships as member
    where member.user_id in ('00000000-0000-4000-8000-000000002806', '00000000-0000-4000-8000-000000002807')
    order by member.user_id$$,
  $$values (1::bigint, '10000000-0000-4000-8000-00000000280b'::uuid, 'active'::text),
    (1::bigint, '10000000-0000-4000-8000-00000000280a'::uuid, 'active'::text)$$,
  'a login that works elsewhere, or here on another record, keeps its membership'
);
select is(
  (select count(*) from public.invitations
    where id in (select id from inv where label in ('u5', 'u6', 'u7')) and user_id is null and status = 'anonymised'),
  3::bigint, 'the old invitations no longer point at a login'
);

-- 4. The operator's look at the owner's login ----------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select throws_ok(
  $$select * from public.rpc_admin_owner_login_info('10000000-0000-4000-8000-00000000280a')$$,
  '42501', null, 'an owner cannot call the operator lookup'
);
reset role;
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select results_eq(
  $$select name, closed_at, user_id, email, email_confirmed, last_sign_in_at
    from public.rpc_admin_owner_login_info('10000000-0000-4000-8000-00000000280a')$$,
  $$values ('Launch Org A'::text, null::timestamptz, '00000000-0000-4000-8000-000000002801'::uuid,
    'launch-u1@example.test'::text, false, null::timestamptz)$$,
  'the operator sees the owner, not the other members, and that they never logged in'
);
select is(
  (select count(*) from public.rpc_admin_owner_login_info('10000000-0000-4000-8000-0000000028ff')),
  0::bigint, 'an unknown organization gives nothing'
);
reset role;

-- 5. Closing an invitation also removes the login made for it -------------------------------------------

-- u8: made for the invitation. u9: the same, but came in once. u10: a login from before it.
insert into auth.users (id, email, created_at, last_sign_in_at) values
  ('00000000-0000-4000-8000-000000002808', 'launch-u8@example.test', clock_timestamp(), null),
  ('00000000-0000-4000-8000-000000002809', 'launch-u9@example.test', clock_timestamp(), clock_timestamp()),
  ('00000000-0000-4000-8000-000000002810', 'launch-u10@example.test', now() - interval '2 days', null),
  ('00000000-0000-4000-8000-000000002811', 'launch-u11@example.test', clock_timestamp(), null);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
insert into inv
select 'u' || n, public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000280a', 'launch-u' || n || '@example.test', 'employee', 'Persoon ' || n,
  array['20000000-0000-4000-8000-0000000028a1']::uuid[], 'L-1' || n)
from unnest(array[8, 9, 10, 11]) as n;
reset role;
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select lives_ok(
  $$select public.rpc_link_invited_user(inv.id, ('00000000-0000-4000-8000-0000000028' || lpad(substr(inv.label, 2), 2, '0'))::uuid)
    from inv where inv.label in ('u8', 'u9', 'u10', 'u11')$$,
  'the logins are linked to their invitations'
);
reset role;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select lives_ok(
  $$select public.rpc_revoke_invitation(inv.id) from inv where inv.label in ('u8', 'u9', 'u10')$$,
  'the invitations are withdrawn'
);
select lives_ok(
  $$select public.rpc_offboard_employee(pg_temp.person('u11'))$$,
  'someone who never accepted is taken out of service'
);
reset role;
select set_eq(
  $$select email::text from auth.users where id in (
    '00000000-0000-4000-8000-000000002808', '00000000-0000-4000-8000-000000002809',
    '00000000-0000-4000-8000-000000002810', '00000000-0000-4000-8000-000000002811')$$,
  $$values ('launch-u9@example.test'), ('launch-u10@example.test')$$,
  'an unused login made for the invitation goes; a used one or one from before it stays'
);
select results_eq(
  $$select label, employee_code from inv join public.employees as employee on employee.id = pg_temp.person(label)
    where label in ('u8', 'u11') order by label$$,
  $$values ('u11'::text, 'L-111'::text), ('u8', null)$$,
  'someone taken out of service keeps their code, a withdrawn invitation frees it'
);

-- u12: a mistyped address two companies invited, A two days ago and B now.
insert into auth.users (id, email, created_at) values
  ('00000000-0000-4000-8000-000000002812', 'launch-u12@example.test', now() - interval '2 days');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
insert into inv select 'u12-a', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000280a', 'launch-u12@example.test', 'employee', 'Persoon 12', '{}'::uuid[]);
select pg_temp.login('00000000-0000-4000-8000-000000002802', '1 minute');
insert into inv select 'u12-b', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000280b', 'launch-u12@example.test', 'employee', 'Persoon 12', '{}'::uuid[]);
reset role;
update public.invitations set created_at = now() - interval '2 days'
where id = (select id from inv where label = 'u12-a');
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
do $$ begin
  perform public.rpc_link_invited_user(inv.id, '00000000-0000-4000-8000-000000002812')
  from pg_temp.inv where inv.label in ('u12-a', 'u12-b');
end $$;
reset role;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
do $$ begin perform public.rpc_revoke_invitation((select id from pg_temp.inv where label = 'u12-a')); end $$;
reset role;
select is(
  (select count(*) from auth.users where id = '00000000-0000-4000-8000-000000002812'),
  1::bigint, 'the login stays while another company still invites that person'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002802', '1 minute');
do $$ begin perform public.rpc_revoke_invitation((select id from pg_temp.inv where label = 'u12-b')); end $$;
reset role;
select is(
  (select count(*) from auth.users where id = '00000000-0000-4000-8000-000000002812'),
  0::bigint, 'and goes with the last invitation'
);

select * from finish();
rollback;
