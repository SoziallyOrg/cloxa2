begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
-- auth.uid() prefers this legacy setting; blank it so request.jwt.claims wins.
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

select plan(15);

-- Fixtures (rolled back). Org A: manager u1 (manages site A1, NO employee row
-- in A), employee u2 (A1). Org B: employees u1 (the same person, B1) and u3
-- (B1). So u1 is a manager in one organization and a plain employee in the
-- other, with a different MFA requirement in each.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000044' || lpad(n::text, 2, '0'))::uuid, 'multiorg-u' || n || '@example.test'
from generate_series(1, 3) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000044a', 'Multi Org A'),
  ('10000000-0000-4000-8000-00000000044b', 'Multi Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000044a1', '10000000-0000-4000-8000-00000000044a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000044b1', '10000000-0000-4000-8000-00000000044b', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000004401', '10000000-0000-4000-8000-00000000044a', '00000000-0000-4000-8000-000000004401', 'manager', 'active'),
  ('30000000-0000-4000-8000-000000004411', '10000000-0000-4000-8000-00000000044b', '00000000-0000-4000-8000-000000004401', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000004402', '10000000-0000-4000-8000-00000000044a', '00000000-0000-4000-8000-000000004402', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000004403', '10000000-0000-4000-8000-00000000044b', '00000000-0000-4000-8000-000000004403', 'employee', 'active');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000004411', '10000000-0000-4000-8000-00000000044b', '00000000-0000-4000-8000-000000004401', 'Pat in B'),
  ('40000000-0000-4000-8000-000000004402', '10000000-0000-4000-8000-00000000044a', '00000000-0000-4000-8000-000000004402', 'Eva in A'),
  ('40000000-0000-4000-8000-000000004403', '10000000-0000-4000-8000-00000000044b', '00000000-0000-4000-8000-000000004403', 'Bob in B');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000044a', '20000000-0000-4000-8000-0000000044a1', null, '30000000-0000-4000-8000-000000004401'),
  ('10000000-0000-4000-8000-00000000044b', '20000000-0000-4000-8000-0000000044b1', '40000000-0000-4000-8000-000000004411', null),
  ('10000000-0000-4000-8000-00000000044a', '20000000-0000-4000-8000-0000000044a1', '40000000-0000-4000-8000-000000004402', null),
  ('10000000-0000-4000-8000-00000000044b', '20000000-0000-4000-8000-0000000044b1', '40000000-0000-4000-8000-000000004403', null);

create temporary table r on commit drop as
select ''::text as label, event.* from public.clock_events as event with no data;
grant select, insert on r to authenticated;

set local role authenticated;

-- Eva (A) and Bob (B) clock in, so each organization has someone else's hours.
select pg_temp.login('00000000-0000-4000-8000-000000004402');
insert into r select 'eva', * from public.rpc_clock(
  'clock_in', '50000000-0000-4000-8000-000000004402', '20000000-0000-4000-8000-0000000044a1');
select throws_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000044b1')$$,
  '42501', 'not_authorized', 'an employee of A cannot clock at a site of B'
);

select pg_temp.login('00000000-0000-4000-8000-000000004403');
insert into r select 'bob', * from public.rpc_clock(
  'clock_in', '50000000-0000-4000-8000-000000004403', '20000000-0000-4000-8000-0000000044b1');

-- Pat, aal1: manager of A, employee of B ------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000004401');

insert into r select 'pat-in', * from public.rpc_clock(
  'clock_in', '50000000-0000-4000-8000-000000004411', '20000000-0000-4000-8000-0000000044b1');
select is(
  (select organization_id from r where label = 'pat-in'),
  '10000000-0000-4000-8000-00000000044b'::uuid,
  'clocking at a B site records the hours in organization B'
);
select is(
  (select employee_id from r where label = 'pat-in'),
  '40000000-0000-4000-8000-000000004411'::uuid,
  'and on the employee row of B, not of any other organization'
);
select throws_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000044a1')$$,
  '42501', 'not_authorized', 'a manager of A without an employee row in A cannot clock at an A site'
);
select is(
  (select count(*) from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000044a'),
  0::bigint, 'at aal1 the A manager reads no clock events of A'
);
select is(
  (select count(*) from public.clock_events),
  1::bigint, 'at aal1 the only clock event Pat reads is their own in B'
);
select is(private.is_privileged('10000000-0000-4000-8000-00000000044a'), false, 'at aal1 the A manager is not privileged in A');
select results_eq(
  'select id from public.employees',
  $$values ('40000000-0000-4000-8000-000000004411'::uuid)$$,
  'at aal1 Pat sees only their own employee row (in B)'
);
select results_eq(
  'select organization_id, state from public.rpc_my_status()',
  $$values ('10000000-0000-4000-8000-00000000044b'::uuid, 'working'::text)$$,
  'my_status lists only the organization where Pat has an employee row'
);

-- Pat, aal2: the manager role in A opens, the employee role in B stays self-only --

select pg_temp.login('00000000-0000-4000-8000-000000004401', '1 minute');

select is(private.is_privileged('10000000-0000-4000-8000-00000000044a'), true, 'at aal2 the A manager is privileged in A');
select is(
  (select count(*) from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000044a'),
  1::bigint, 'at aal2 the A manager reads the hours of the managed site in A'
);
select throws_ok(
  $$select public.rpc_clock('clock_in', gen_random_uuid(), '20000000-0000-4000-8000-0000000044a1')$$,
  '42501', 'not_authorized', 'aal2 does not turn a manager into someone who can clock without an employee row'
);
select is(private.is_privileged('10000000-0000-4000-8000-00000000044b'), false, 'an employee of B is never privileged in B, aal2 or not');
select is(
  (select count(*) from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000044b'),
  1::bigint, 'in B, even at aal2, Pat reads only their own event, not Bob''s'
);
insert into r select 'pat-out', * from public.rpc_clock(
  'clock_out', '50000000-0000-4000-8000-000000004412', '20000000-0000-4000-8000-0000000044b1');
select is(
  (select organization_id from r where label = 'pat-out'),
  '10000000-0000-4000-8000-00000000044b'::uuid,
  'clocking out at the B site is recorded in B again'
);

select * from finish();
rollback;
