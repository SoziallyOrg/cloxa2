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
create function pg_temp.login(p_sub text, p_mfa_age interval default null)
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
    'aal', case when p_mfa_age is null then 'aal1' else 'aal2' end,
    'amr', case
      when p_mfa_age is null then jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', v_now))
      else jsonb_build_array(
        jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now() - p_mfa_age)::bigint),
        jsonb_build_object('method', 'otp', 'timestamp', v_now))
    end
  )::text, true);
end;
$$;

select plan(11);

-- Fixtures (rolled back). Org A (Europe/Brussels): owner u1, employee u2 (the
-- leaver), employee u3 (stays). Org B: owner u4. u2 and u3 share one pattern:
-- weekdays 08:00-16:00, an extra night block on Wednesday (20:00-02:00) and a
-- Friday exception on 2027-02-19.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000280' || n)::uuid, 'left-at-u' || n || '@example.test'
from generate_series(1, 4) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000280a', 'Left at Org A'),
  ('10000000-0000-4000-8000-00000000280b', 'Left at Org B');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-00000000280' || n)::uuid,
  case when n = 4 then '10000000-0000-4000-8000-00000000280b' else '10000000-0000-4000-8000-00000000280a' end::uuid,
  ('00000000-0000-4000-8000-00000000280' || n)::uuid,
  (array['owner', 'employee', 'employee', 'owner'])[n],
  'active'
from generate_series(1, 4) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-00000000280' || n)::uuid,
  case when n = 4 then '10000000-0000-4000-8000-00000000280b' else '10000000-0000-4000-8000-00000000280a' end::uuid,
  ('00000000-0000-4000-8000-00000000280' || n)::uuid,
  'Left at employee ' || n
from generate_series(1, 4) as n;

insert into public.schedules (organization_id, employee_id, version, valid_from, pattern, created_by)
select '10000000-0000-4000-8000-00000000280a', ('40000000-0000-4000-8000-00000000280' || n)::uuid, 1, '2027-01-01',
  '{"mon": [{"start": "08:00", "end": "16:00"}],
    "tue": [{"start": "08:00", "end": "16:00"}],
    "wed": [{"start": "08:00", "end": "16:00"}, {"start": "20:00", "end": "02:00"}],
    "thu": [{"start": "08:00", "end": "16:00"}],
    "fri": [{"start": "08:00", "end": "16:00"}],
    "exceptions": [{"date": "2027-02-19", "blocks": [{"start": "10:00", "end": "12:00"}]}]}',
  '00000000-0000-4000-8000-000000002801'
from generate_series(2, 3) as n;

-- Structure ---------------------------------------------------------------------------

select ok(
  (select p.prosecdef and exists (
      select 1 from unnest(p.proconfig) as setting where setting in ('search_path=""', 'search_path=')
    )
   from pg_proc as p
   where p.oid = 'private.schedule_for(uuid, date, date)'::regprocedure),
  'private.schedule_for stays security definer with an empty search_path'
);
select ok(
  not pg_catalog.has_function_privilege('authenticated', 'private.schedule_for(uuid, date, date)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'private.schedule_for(uuid, date, date)', 'EXECUTE'),
  'private.schedule_for is not directly callable by clients'
);

-- Before leaving ------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select is(
  (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000002802', '2027-02-15', '2027-02-28')),
  12::bigint, 'before leaving, every planned block of the two weeks is returned'
);
reset role;

-- Offboarded with last working day Wednesday 2027-02-17 (what
-- private.offboard_employee writes; set directly so the dates are fixed).
update public.employees set left_at = '2027-02-17', active = false
where id = '40000000-0000-4000-8000-000000002802';
update public.memberships set status = 'suspended'
where id = '30000000-0000-4000-8000-000000002802';

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select results_eq(
  $$select day, start_at, end_at from public.rpc_schedule_for('40000000-0000-4000-8000-000000002802', '2027-02-15', '2027-02-28')$$,
  $$values
    ('2027-02-15'::date, '2027-02-15 07:00Z'::timestamptz, '2027-02-15 15:00Z'::timestamptz),
    ('2027-02-16'::date, '2027-02-16 07:00Z'::timestamptz, '2027-02-16 15:00Z'::timestamptz),
    ('2027-02-17'::date, '2027-02-17 07:00Z'::timestamptz, '2027-02-17 15:00Z'::timestamptz),
    ('2027-02-17'::date, '2027-02-17 19:00Z'::timestamptz, '2027-02-18 01:00Z'::timestamptz)$$,
  'a leaver keeps blocks up to and including left_at (also the night block that ends the next morning), none after'
);
select is(
  (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000002802', '2027-02-18', '2027-03-31')),
  0::bigint, 'a range that starts after left_at has no planned blocks, exceptions included'
);
select results_eq(
  $$select day, start_at, end_at from public.rpc_schedule_for('40000000-0000-4000-8000-000000002802', '2027-02-01', '2027-02-17')$$,
  $$select day, start_at, end_at from public.rpc_schedule_for('40000000-0000-4000-8000-000000002803', '2027-02-01', '2027-02-17')$$,
  'blocks up to left_at are identical to those of a colleague with the same pattern'
);
select is(
  (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000002803', '2027-02-15', '2027-02-28')),
  12::bigint, 'an active employee''s schedule is unchanged'
);
reset role;

select is(
  (select count(*) from public.schedules where employee_id = '40000000-0000-4000-8000-000000002802'),
  1::bigint, 'the leaver''s schedule versions are kept, only the expansion stops'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002804', '1 minute');
select throws_ok(
  $$select * from public.rpc_schedule_for('40000000-0000-4000-8000-000000002802', '2027-02-15', '2027-02-28')$$,
  '42501', 'not_authorized', 'org B cannot read the org A leaver''s schedule'
);
select pg_temp.login('00000000-0000-4000-8000-000000002802');
select throws_ok(
  $$select * from public.rpc_schedule_for('40000000-0000-4000-8000-000000002802', '2027-02-15', '2027-02-28')$$,
  '42501', 'not_authorized', 'the leaver with a suspended membership cannot read the schedule'
);
reset role;

-- In service again without an absence (reinstate_employee also keeps the days away, see
-- schedule_day_changes.test.sql): blocks come back.
update public.employees set left_at = null, active = true
where id = '40000000-0000-4000-8000-000000002802';

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002801', '1 minute');
select is(
  (select count(*) from public.rpc_schedule_for('40000000-0000-4000-8000-000000002802', '2027-02-15', '2027-02-28')),
  12::bigint, 'after reinstating, every planned block is returned again'
);
reset role;

select * from finish();
rollback;
