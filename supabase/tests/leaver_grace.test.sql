begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

-- P48 (ADR 010): for 30 days after left_at a manager may still correct a leaver's
-- hours up to left_at (rpc_manager_correct, and approving a pending request);
-- never events after left_at, never after day 30, never for anonymised people.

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

-- The organization's (Brussels) date n days ago, and local noon of it.
create function pg_temp.bdate(p_days integer)
returns date
language sql
as $$ select (now() at time zone 'Europe/Brussels')::date - p_days; $$;

create function pg_temp.noon(p_days integer)
returns timestamptz
language sql
as $$ select (pg_temp.bdate(p_days)::timestamp + time '12:00') at time zone 'Europe/Brussels'; $$;

-- Items 'type:days:hours': that type at local noon of n days ago, plus the hours.
create function pg_temp.add_local(p_site uuid, variadic p_items text[])
returns jsonb
language sql
as $$
  select jsonb_build_object('events', jsonb_agg(jsonb_build_object(
    'type', split_part(item, ':', 1),
    'occurred_at', pg_temp.noon(split_part(item, ':', 2)::integer) + (split_part(item, ':', 3) || ' hours')::interval,
    'site_id', p_site
  ) order by ordinal))
  from unnest(p_items) with ordinality as items (item, ordinal);
$$;

create function pg_temp.adjust_local(p_target uuid, p_days integer, p_hours integer)
returns jsonb
language sql
as $$
  select jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
    'target_event_id', p_target,
    'occurred_at', pg_temp.noon(p_days) + (p_hours || ' hours')::interval)));
$$;

select plan(33);

-- Fixtures (rolled back). Org A: owner u1, manager u2 (manages site A1). Org B: owner u3.
-- Leavers of A: l1 left 5 days ago (inside the window), l2 30 days ago (last day),
-- l3 31 days ago (closed), l4 anonymised, l5 inactive without left_at, l6 left 5
-- days ago but works at A2 (not managed by u2). lb: a leaver of org B. act: active.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000480' || n)::uuid, 'leaver-grace-u' || n || '@example.test'
from generate_series(1, 5) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-000000004801', 'Leaver Grace Org A'),
  ('10000000-0000-4000-8000-000000004802', 'Leaver Grace Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-000000004801', '10000000-0000-4000-8000-000000004801', 'Site A1'),
  ('20000000-0000-4000-8000-000000004802', '10000000-0000-4000-8000-000000004801', 'Site A2'),
  ('20000000-0000-4000-8000-000000004803', '10000000-0000-4000-8000-000000004802', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000004801', '10000000-0000-4000-8000-000000004801', '00000000-0000-4000-8000-000000004801', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000004802', '10000000-0000-4000-8000-000000004801', '00000000-0000-4000-8000-000000004802', 'manager', 'active'),
  ('30000000-0000-4000-8000-000000004803', '10000000-0000-4000-8000-000000004802', '00000000-0000-4000-8000-000000004803', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000004805', '10000000-0000-4000-8000-000000004801', '00000000-0000-4000-8000-000000004805', 'employee', 'active');

insert into public.employees (id, organization_id, user_id, display_name, active, left_at, anonymised_at) values
  ('40000000-0000-4000-8000-000000004811', '10000000-0000-4000-8000-000000004801', null, 'Leaver 1', false, pg_temp.bdate(5), null),
  ('40000000-0000-4000-8000-000000004812', '10000000-0000-4000-8000-000000004801', null, 'Leaver 2', false, pg_temp.bdate(30), null),
  ('40000000-0000-4000-8000-000000004813', '10000000-0000-4000-8000-000000004801', null, 'Leaver 3', false, pg_temp.bdate(31), null),
  ('40000000-0000-4000-8000-000000004814', '10000000-0000-4000-8000-000000004801', null, 'Anoniem', false, pg_temp.bdate(5), now()),
  ('40000000-0000-4000-8000-000000004815', '10000000-0000-4000-8000-000000004801', null, 'Inactive', false, null, null),
  ('40000000-0000-4000-8000-000000004816', '10000000-0000-4000-8000-000000004801', null, 'Leaver 6', false, pg_temp.bdate(5), null),
  ('40000000-0000-4000-8000-000000004817', '10000000-0000-4000-8000-000000004802', null, 'Leaver B', false, pg_temp.bdate(5), null),
  ('40000000-0000-4000-8000-000000004818', '10000000-0000-4000-8000-000000004801', null, 'Active', true, null, null);

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', null),
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004812', null),
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004813', null),
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004814', null),
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004815', null),
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004802', '40000000-0000-4000-8000-000000004816', null),
  ('10000000-0000-4000-8000-000000004802', '20000000-0000-4000-8000-000000004803', '40000000-0000-4000-8000-000000004817', null),
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004818', null),
  ('10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', null, '30000000-0000-4000-8000-000000004802');

-- Past events through the append trigger. Times are local noon of n days ago plus
-- hours. l1: pair at day 10 (..01/02), pair at 20 (..03/04), a pair after left_at at
-- day 3 (..05/06), a pair on left_at day 5 (..07/08), a pair at day 8 (..09/10).
insert into public.clock_events (
  id, organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key, prev_hash, hash
)
select id::uuid, org::uuid, site::uuid, employee::uuid, type, pg_temp.noon(days) + (hours || ' hours')::interval,
  'correction', '00000000-0000-4000-8000-000000004801', gen_random_uuid(), '\x00', '\x00'
from (values
  ('e0000000-0000-4000-8000-000000480103', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_in', 20, -4),
  ('e0000000-0000-4000-8000-000000480104', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_out', 20, 4),
  ('e0000000-0000-4000-8000-000000480101', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_in', 10, -4),
  ('e0000000-0000-4000-8000-000000480102', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_out', 10, 4),
  ('e0000000-0000-4000-8000-000000480109', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_in', 8, -4),
  ('e0000000-0000-4000-8000-000000480110', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_out', 8, 4),
  ('e0000000-0000-4000-8000-000000480107', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_in', 5, -4),
  ('e0000000-0000-4000-8000-000000480108', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_out', 5, 4),
  ('e0000000-0000-4000-8000-000000480105', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_in', 3, -4),
  ('e0000000-0000-4000-8000-000000480106', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 'clock_out', 3, 4),
  ('e0000000-0000-4000-8000-000000480201', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004812', 'clock_in', 35, -4),
  ('e0000000-0000-4000-8000-000000480202', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004812', 'clock_out', 35, 4),
  ('e0000000-0000-4000-8000-000000480301', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004813', 'clock_in', 35, -4),
  ('e0000000-0000-4000-8000-000000480302', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004813', 'clock_out', 35, 4),
  ('e0000000-0000-4000-8000-000000480401', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004814', 'clock_in', 10, -4),
  ('e0000000-0000-4000-8000-000000480402', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004814', 'clock_out', 10, 4),
  ('e0000000-0000-4000-8000-000000480501', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004815', 'clock_in', 10, -4),
  ('e0000000-0000-4000-8000-000000480502', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004815', 'clock_out', 10, 4),
  ('e0000000-0000-4000-8000-000000480601', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004802', '40000000-0000-4000-8000-000000004816', 'clock_in', 10, -4),
  ('e0000000-0000-4000-8000-000000480602', '10000000-0000-4000-8000-000000004801', '20000000-0000-4000-8000-000000004802', '40000000-0000-4000-8000-000000004816', 'clock_out', 10, 4),
  ('e0000000-0000-4000-8000-000000480701', '10000000-0000-4000-8000-000000004802', '20000000-0000-4000-8000-000000004803', '40000000-0000-4000-8000-000000004817', 'clock_in', 10, -4),
  ('e0000000-0000-4000-8000-000000480702', '10000000-0000-4000-8000-000000004802', '20000000-0000-4000-8000-000000004803', '40000000-0000-4000-8000-000000004817', 'clock_out', 10, 4)
) as fixture (id, org, site, employee, type, days, hours);

-- Pending requests of the employee side (decided below). p1: l1, before left_at.
-- p2: l1, after left_at. p3: l3 (window closed). p4: anonymised l4. p5: l1, for the
-- cross-tenant decision.
insert into public.correction_requests (id, organization_id, employee_id, requested_by, kind, proposed, reason)
select id::uuid, '10000000-0000-4000-8000-000000004801', employee::uuid, '00000000-0000-4000-8000-000000004805', 'add',
  pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:' || days || ':-3', 'clock_out:' || days || ':3'),
  'Vergeten'
from (values
  ('50000000-0000-4000-8000-000000004801', '40000000-0000-4000-8000-000000004811', 14),
  ('50000000-0000-4000-8000-000000004802', '40000000-0000-4000-8000-000000004811', 2),
  ('50000000-0000-4000-8000-000000004803', '40000000-0000-4000-8000-000000004813', 40),
  ('50000000-0000-4000-8000-000000004804', '40000000-0000-4000-8000-000000004814', 12),
  ('50000000-0000-4000-8000-000000004805', '40000000-0000-4000-8000-000000004811', 16)
) as pending (id, employee, days);

create temporary table r on commit drop as
select ''::text as label, request.* from public.correction_requests as request with no data;
grant select, insert on r to authenticated;

create temporary table snapshot (label text, events bigint) on commit drop;
grant select, insert on snapshot to authenticated;

-- Inside the window (leaver l1, left 5 days ago) --------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004802', '1 minute');

insert into r select 'add', * from public.rpc_manager_correct(
  '40000000-0000-4000-8000-000000004811', 'add', '{}',
  pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:12:-4', 'clock_out:12:4'), 'Vergeten');
select results_eq(
  $$select status, origin, employee_id from r where label = 'add'$$,
  $$values ('approved'::text, 'manager'::text, '40000000-0000-4000-8000-000000004811'::uuid)$$,
  'a manager adds hours to a leaver inside the window'
);

insert into r select 'adjust', * from public.rpc_manager_correct(
  '40000000-0000-4000-8000-000000004811', 'adjust', array['e0000000-0000-4000-8000-000000480102'::uuid],
  pg_temp.adjust_local('e0000000-0000-4000-8000-000000480102', 10, 5), 'Later vertrokken');
select results_eq(
  $$select type, supersedes_event_id, actor_user_id from public.clock_events
    where correction_id = (select id from r where label = 'adjust')$$,
  $$values ('clock_out'::text, 'e0000000-0000-4000-8000-000000480102'::uuid, '00000000-0000-4000-8000-000000004802'::uuid)$$,
  'a manager adjusts a leaver''s event inside the window'
);

select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'remove',
    array['e0000000-0000-4000-8000-000000480103', 'e0000000-0000-4000-8000-000000480104']::uuid[], '{}', 'Verkeerde dag')$$,
  'a manager removes a leaver''s shift inside the window'
);

select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'adjust',
    array['e0000000-0000-4000-8000-000000480108'::uuid],
    pg_temp.adjust_local('e0000000-0000-4000-8000-000000480108', 5, 8), 'Later vertrokken')$$,
  'the day of left_at itself can still be corrected'
);

reset role;
insert into snapshot select 'l1', count(*) from public.clock_events
where employee_id = '40000000-0000-4000-8000-000000004811';
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004802', '1 minute');

-- Never after left_at --------------------------------------------------------------------

select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:4:-4', 'clock_out:4:4'), 'x')$$,
  '22023', 'event_after_left_at', 'no events are added after left_at'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:12:-2', 'clock_out:4:0'), 'x')$$,
  '22023', 'event_after_left_at', 'one event after left_at refuses the whole correction'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'adjust',
    array['e0000000-0000-4000-8000-000000480110'::uuid],
    pg_temp.adjust_local('e0000000-0000-4000-8000-000000480110', 4, 4), 'x')$$,
  '22023', 'event_after_left_at', 'an event cannot be moved to after left_at'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'remove',
    array['e0000000-0000-4000-8000-000000480105', 'e0000000-0000-4000-8000-000000480106']::uuid[], '{}', 'x')$$,
  '22023', 'event_after_left_at', 'events after left_at cannot be removed'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'adjust',
    array['e0000000-0000-4000-8000-000000480106'::uuid],
    pg_temp.adjust_local('e0000000-0000-4000-8000-000000480106', 8, 2), 'x')$$,
  '22023', 'event_after_left_at', 'events after left_at cannot be adjusted either'
);
reset role;
select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000004811'),
  (select events from snapshot where label = 'l1'),
  'the refusals appended nothing'
);

-- The last day and the day after -------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004802', '1 minute');
select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004812', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:37:-4', 'clock_out:37:4'), 'Vergeten')$$,
  'day 30 after left_at is the last day of the window'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004813', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:37:-4', 'clock_out:37:4'), 'x')$$,
  '22023', 'employee_inactive', 'day 31 after left_at is refused'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004813', 'remove',
    array['e0000000-0000-4000-8000-000000480301', 'e0000000-0000-4000-8000-000000480302']::uuid[], '{}', 'x')$$,
  '22023', 'employee_inactive', 'day 31 after left_at: nothing can be removed either'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004815', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:12:-4', 'clock_out:12:4'), 'x')$$,
  '22023', 'employee_inactive', 'inactive without a leave date gets no grace window'
);

-- Anonymised: never --------------------------------------------------------------------------

select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004814', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:12:-4', 'clock_out:12:4'), 'x')$$,
  '22023', 'employee_anonymised', 'an anonymised leaver cannot be given events'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004814', 'remove',
    array['e0000000-0000-4000-8000-000000480401', 'e0000000-0000-4000-8000-000000480402']::uuid[], '{}', 'x')$$,
  '22023', 'employee_anonymised', 'an anonymised leaver''s events cannot be removed'
);

-- Same hierarchy, MFA and tenancy as every manager correction -----------------------------------

select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004816', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004802', 'clock_in:12:-4', 'clock_out:12:4'), 'x')$$,
  '42501', 'not_authorized', 'a manager does not correct a leaver of a site they do not manage'
);
select pg_temp.login('00000000-0000-4000-8000-000000004802');
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:13:-4', 'clock_out:13:4'), 'x')$$,
  '42501', 'not_authorized', 'a leaver is not corrected without fresh MFA'
);
select pg_temp.login('00000000-0000-4000-8000-000000004801', '1 minute');
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004817', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004803', 'clock_in:12:-4', 'clock_out:12:4'), 'x')$$,
  '42501', 'not_authorized', 'the owner of org A cannot correct a leaver of org B'
);
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004817', 'remove',
    array['e0000000-0000-4000-8000-000000480701', 'e0000000-0000-4000-8000-000000480702']::uuid[], '{}', 'x')$$,
  '42501', 'not_authorized', 'nor remove the events of a leaver of org B'
);
select pg_temp.login('00000000-0000-4000-8000-000000004803', '1 minute');
select throws_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004811', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:13:-4', 'clock_out:13:4'), 'x')$$,
  '42501', 'not_authorized', 'the owner of org B cannot correct a leaver of org A'
);
select pg_temp.login('00000000-0000-4000-8000-000000004802', '1 minute');
select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000004818', 'add', '{}',
    pg_temp.add_local('20000000-0000-4000-8000-000000004801', 'clock_in:2:-4', 'clock_out:2:4'), 'Vergeten')$$,
  'an active employee is corrected as before'
);

-- Approving a pending request ------------------------------------------------------------------------

insert into r select 'p1', * from public.rpc_decide_correction('50000000-0000-4000-8000-000000004801', 'approved');
select results_eq(
  $$select status, (select count(*) from public.clock_events where correction_id = r.id)
    from r where label = 'p1'$$,
  $$values ('approved'::text, 2::bigint)$$,
  'a pending request about the period before left_at is approved inside the window'
);
select throws_ok(
  $$select public.rpc_decide_correction('50000000-0000-4000-8000-000000004802', 'approved')$$,
  '22023', 'event_after_left_at', 'a pending request about days after left_at is not approved'
);
select results_eq(
  $$select status from public.rpc_decide_correction('50000000-0000-4000-8000-000000004802', 'rejected', 'Te laat')$$,
  $$values ('rejected'::text)$$,
  'it can still be rejected'
);
select throws_ok(
  $$select public.rpc_decide_correction('50000000-0000-4000-8000-000000004803', 'approved')$$,
  '22023', 'employee_inactive', 'a pending request is not approved on day 31 after left_at'
);
select results_eq(
  $$select status from public.rpc_decide_correction('50000000-0000-4000-8000-000000004803', 'rejected', 'Te laat')$$,
  $$values ('rejected'::text)$$,
  'and can be rejected then'
);
select throws_ok(
  $$select public.rpc_decide_correction('50000000-0000-4000-8000-000000004804', 'approved')$$,
  '22023', 'employee_anonymised', 'a pending request of an anonymised person is not approved'
);
select pg_temp.login('00000000-0000-4000-8000-000000004803', '1 minute');
select throws_ok(
  $$select public.rpc_decide_correction('50000000-0000-4000-8000-000000004805', 'approved')$$,
  '42501', 'not_authorized', 'the owner of org B cannot approve a request of a leaver of org A'
);
reset role;

select is(
  (select count(*) from public.clock_events where employee_id = '40000000-0000-4000-8000-000000004813'
    and source = 'correction' and actor_user_id = '00000000-0000-4000-8000-000000004802'),
  0::bigint, 'nothing was appended for the leaver whose window is closed'
);
select is(
  (select count(*) from public.audit_log as log
   where log.entity_id = (select id from r where label = 'add')
     and log.action in ('correction_request.created', 'correction_request.approved')),
  2::bigint, 'a correction for a leaver is audited like any other'
);

-- Helpers are internal ---------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004801', '1 minute');
select throws_ok(
  $$select private.leaver_grace_open(null::public.employees)$$,
  '42501', null, 'the window check is not executable by authenticated'
);
select throws_ok(
  $$select private.assert_before_left_at(null::public.employees, '{}'::timestamptz[])$$,
  '42501', null, 'the left_at check is not executable by authenticated'
);
reset role;

select * from finish();
rollback;
