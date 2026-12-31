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

select plan(23);

-- Fixtures (rolled back). Org A: owner u1, manager u2 (manages A1), employee u3 (A1),
-- employee u4 (A2). Org B: owner u5 (B1).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000520' || n)::uuid, 'plan-log-u' || n || '@example.test'
from generate_series(1, 5) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000520a', 'Plan Log Org A'),
  ('10000000-0000-4000-8000-00000000520b', 'Plan Log Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000052a1', '10000000-0000-4000-8000-00000000520a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000052a2', '10000000-0000-4000-8000-00000000520a', 'Site A2'),
  ('20000000-0000-4000-8000-0000000052b1', '10000000-0000-4000-8000-00000000520b', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-00000000520' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000520b' else '10000000-0000-4000-8000-00000000520a' end::uuid,
  ('00000000-0000-4000-8000-00000000520' || n)::uuid,
  (array['owner', 'manager', 'employee', 'employee', 'owner'])[n],
  'active'
from generate_series(1, 5) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-00000000520' || n)::uuid,
  case when n = 5 then '10000000-0000-4000-8000-00000000520b' else '10000000-0000-4000-8000-00000000520a' end::uuid,
  ('00000000-0000-4000-8000-00000000520' || n)::uuid,
  'Plan log employee ' || n
from generate_series(1, 5) as n;

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000520a', '20000000-0000-4000-8000-0000000052a1', '40000000-0000-4000-8000-000000005203', null),
  ('10000000-0000-4000-8000-00000000520a', '20000000-0000-4000-8000-0000000052a2', '40000000-0000-4000-8000-000000005204', null),
  ('10000000-0000-4000-8000-00000000520b', '20000000-0000-4000-8000-0000000052b1', '40000000-0000-4000-8000-000000005205', null),
  ('10000000-0000-4000-8000-00000000520a', '20000000-0000-4000-8000-0000000052a1', null, '30000000-0000-4000-8000-000000005202');

select ok(
  not exists (
    select 1
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role)
    where has_function_privilege(api.role, 'private.record_schedule_export(uuid, date, date, uuid, uuid, text)', 'EXECUTE')
  ),
  'no API role can call the private function itself'
);

-- Refused -----------------------------------------------------------------------------------------

set local role anon;
set local "request.jwt.claims" = '{"role":"anon"}';
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, null)$$,
  '42501', null, 'anon cannot execute rpc_record_schedule_export'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000005203', '1 minute');
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, null)$$,
  '42501', 'not_authorized', 'an employee cannot record a download of the plan'
);
select pg_temp.login('00000000-0000-4000-8000-000000005202');
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, null)$$,
  '42501', 'not_authorized', 'a manager without aal2 is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005205', '1 minute');
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, null)$$,
  '42501', 'not_authorized', 'the owner of org B is refused in org A'
);
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520b', '2026-12-28', '2027-01-03', '20000000-0000-4000-8000-0000000052a1', null)$$,
  '42501', 'not_authorized', 'a location of another organization is refused'
);
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520b', '2026-12-28', '2027-01-03', null, '40000000-0000-4000-8000-000000005203')$$,
  '42501', 'not_authorized', 'a person of another organization is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005202', '1 minute');
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, '40000000-0000-4000-8000-000000005204')$$,
  '42501', 'not_authorized', 'a manager cannot name a person of a location they do not manage'
);
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-25', null, null)$$,
  '22023', 'invalid_period', 'more than four weeks is refused'
);
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2026-12-27', null, null)$$,
  '22023', 'invalid_period', 'a period that ends before it starts is refused'
);
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', null, '2027-01-03')$$,
  '22023', 'invalid_period', 'a period without a start is refused'
);
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, null, 'Jan Janssens')$$,
  '22023', 'invalid_statute', 'free text as a statute is refused'
);

reset role;
select is(
  (select count(*) from public.audit_log where action = 'export.schedule_downloaded' and organization_id in ('10000000-0000-4000-8000-00000000520a', '10000000-0000-4000-8000-00000000520b')),
  0::bigint,
  'a refused call writes nothing'
);

-- Recorded ----------------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000005202', '1 minute');
select lives_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', '20000000-0000-4000-8000-0000000052a1', '40000000-0000-4000-8000-000000005203')$$,
  'a manager records a download for a person of their own location'
);
select pg_temp.login('00000000-0000-4000-8000-000000005201', '1 minute');
select lives_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-24', null, null)$$,
  'an owner records four weeks of everybody'
);
select lives_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-10', null, null, 'flexi')$$,
  'an owner records two weeks of one statute'
);

reset role;
select results_eq(
  $$select actor_user_id, entity, entity_id, metadata from public.audit_log
    where organization_id = '10000000-0000-4000-8000-00000000520a' and action = 'export.schedule_downloaded'
    order by metadata ->> 'period_to'$$,
  $$values
    ('00000000-0000-4000-8000-000000005202'::uuid, 'organization', '10000000-0000-4000-8000-00000000520a'::uuid,
      '{"format": "csv", "period_from": "2026-12-28", "period_to": "2027-01-03", "site_id": "20000000-0000-4000-8000-0000000052a1", "employee_id": "40000000-0000-4000-8000-000000005203"}'::jsonb),
    ('00000000-0000-4000-8000-000000005201'::uuid, 'organization', '10000000-0000-4000-8000-00000000520a'::uuid,
      '{"format": "csv", "period_from": "2026-12-28", "period_to": "2027-01-10", "statute": "flexi"}'::jsonb),
    ('00000000-0000-4000-8000-000000005201'::uuid, 'organization', '10000000-0000-4000-8000-00000000520a'::uuid,
      '{"format": "csv", "period_from": "2026-12-28", "period_to": "2027-01-24"}'::jsonb)$$,
  'the rows say who, which weeks and which choices, and hold no names'
);
select is(private.verify_audit_chain('10000000-0000-4000-8000-00000000520a'), null::uuid, 'the chain of the log still verifies');

-- At most 20 an hour ------------------------------------------------------------------------------

set local role authenticated;
select lives_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03')
    from generate_series(1, 18)$$,
  'twenty in one hour are fine'
);
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, null)$$,
  '54000', 'export_rate_limited', 'the next one is refused'
);
select pg_temp.login('00000000-0000-4000-8000-000000005202', '1 minute');
select lives_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', null, null)$$,
  'the limit is per person'
);
select lives_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03', '20000000-0000-4000-8000-0000000052a2')$$,
  'a manager may name another location of the organization, as on the page'
);

reset role;
update public.memberships set status = 'suspended' where id = '30000000-0000-4000-8000-000000005202';
set local role authenticated;
select throws_ok(
  $$select public.rpc_record_schedule_export('10000000-0000-4000-8000-00000000520a', '2026-12-28', '2027-01-03')$$,
  '42501', 'not_authorized', 'a suspended manager is refused'
);

select * from finish();
rollback;
