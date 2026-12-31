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

-- Sign in as p_sub for the rest of the transaction (aal2 with a TOTP verified p_mfa_age ago).
create function pg_temp.login(p_sub text, p_mfa_age interval)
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
    'aal', 'aal2',
    'amr', jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now() - p_mfa_age)::bigint),
      jsonb_build_object('method', 'otp', 'timestamp', v_now))
  )::text, true);
end;
$$;

create function pg_temp.logout() returns void language sql as $$
  select set_config('request.jwt.claims', '', true);
$$;

select plan(89);

-- Fixtures (rolled back). Org A (closed, then anonymised): owner u01 (Olga), admin u02 (Ada), employee u03
-- (Walt, open shift, has a code), employee u04 (Wanda, also active in B), employee u06 (Greta, suspended in B),
-- admin u07 WITHOUT an employee row, kiosk-only Eva (PIN, pending invitation), Lena (left earlier).
-- Org B (stays open): owner u05, u04, u06 (suspended). Org C (closed, anonymised by the nightly job): owner u08.
-- u09 (Ivo) only exists through a linked invitation in A (an invited membership that closing removes).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000037' || lpad(n::text, 2, '0'))::uuid, 'anon37-u' || n || '@example.test'
from generate_series(1, 9) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000370a', 'Anon Org A'),
  ('10000000-0000-4000-8000-00000000370b', 'Anon Org B'),
  ('10000000-0000-4000-8000-00000000370c', 'Anon Org C');

insert into public.sites (id, organization_id, name, address) values
  ('20000000-0000-4000-8000-0000000037a1', '10000000-0000-4000-8000-00000000370a', 'Site A1', 'Dorpsstraat 1'),
  ('20000000-0000-4000-8000-0000000037b1', '10000000-0000-4000-8000-00000000370b', 'Site B1', 'Straat B'),
  ('20000000-0000-4000-8000-0000000037c1', '10000000-0000-4000-8000-00000000370c', 'Site C1', null);

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000003701', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003701', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000003702', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003702', 'admin', 'active'),
  ('30000000-0000-4000-8000-000000003703', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003703', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000003704', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003704', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000003706', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003706', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000003707', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003707', 'admin', 'active'),
  ('30000000-0000-4000-8000-000000003709', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003709', 'employee', 'invited'),
  ('30000000-0000-4000-8000-0000000037b5', '10000000-0000-4000-8000-00000000370b', '00000000-0000-4000-8000-000000003705', 'owner', 'active'),
  ('30000000-0000-4000-8000-0000000037b4', '10000000-0000-4000-8000-00000000370b', '00000000-0000-4000-8000-000000003704', 'employee', 'active'),
  ('30000000-0000-4000-8000-0000000037b6', '10000000-0000-4000-8000-00000000370b', '00000000-0000-4000-8000-000000003706', 'employee', 'suspended'),
  ('30000000-0000-4000-8000-0000000037c8', '10000000-0000-4000-8000-00000000370c', '00000000-0000-4000-8000-000000003708', 'owner', 'active');

insert into public.employees (id, organization_id, user_id, display_name, employee_code) values
  ('40000000-0000-4000-8000-000000003701', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003701', 'Olga Owner', null),
  ('40000000-0000-4000-8000-000000003702', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003702', 'Ada Admin', null),
  ('40000000-0000-4000-8000-000000003703', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003703', 'Walt Werkt', 'W-1'),
  ('40000000-0000-4000-8000-000000003704', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003704', 'Wanda in A', null),
  ('40000000-0000-4000-8000-000000003706', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003706', 'Greta in A', null),
  ('40000000-0000-4000-8000-000000003791', '10000000-0000-4000-8000-00000000370a', null, 'Eva Een', null),
  ('40000000-0000-4000-8000-000000003793', '10000000-0000-4000-8000-00000000370a', '00000000-0000-4000-8000-000000003709', 'Ivo Invited', null),
  ('40000000-0000-4000-8000-0000000037b4', '10000000-0000-4000-8000-00000000370b', '00000000-0000-4000-8000-000000003704', 'Wanda in B', null),
  ('40000000-0000-4000-8000-0000000037b5', '10000000-0000-4000-8000-00000000370b', '00000000-0000-4000-8000-000000003705', 'Bea Owner B', null),
  ('40000000-0000-4000-8000-0000000037b6', '10000000-0000-4000-8000-00000000370b', '00000000-0000-4000-8000-000000003706', 'Greta in B', null),
  ('40000000-0000-4000-8000-0000000037c8', '10000000-0000-4000-8000-00000000370c', '00000000-0000-4000-8000-000000003708', 'Cleo Owner C', null);

insert into public.employees (id, organization_id, user_id, display_name, active, left_at) values
  ('40000000-0000-4000-8000-000000003792', '10000000-0000-4000-8000-00000000370a', null, 'Lena Weg', false, date '2025-03-14');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000370a', '20000000-0000-4000-8000-0000000037a1', '40000000-0000-4000-8000-000000003703', null),
  ('10000000-0000-4000-8000-00000000370a', '20000000-0000-4000-8000-0000000037a1', null, '30000000-0000-4000-8000-000000003707'),
  ('10000000-0000-4000-8000-00000000370b', '20000000-0000-4000-8000-0000000037b1', '40000000-0000-4000-8000-0000000037b4', null);

-- Facts: A (one with a clock-in point), B.
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id,
  idempotency_key, geo)
values
  ('10000000-0000-4000-8000-00000000370a', '20000000-0000-4000-8000-0000000037a1', '40000000-0000-4000-8000-000000003703',
   'clock_in', now() - interval '3 hours', 'correction', '00000000-0000-4000-8000-000000003701', gen_random_uuid(),
   '{"lat": 51.05, "lng": 3.72}'::jsonb),
  ('10000000-0000-4000-8000-00000000370a', '20000000-0000-4000-8000-0000000037a1', '40000000-0000-4000-8000-000000003704',
   'clock_in', now() - interval '2 days', 'correction', '00000000-0000-4000-8000-000000003701', gen_random_uuid(), null),
  ('10000000-0000-4000-8000-00000000370a', '20000000-0000-4000-8000-0000000037a1', '40000000-0000-4000-8000-000000003704',
   'clock_out', now() - interval '2 days' + interval '8 hours', 'correction', '00000000-0000-4000-8000-000000003701', gen_random_uuid(), null),
  ('10000000-0000-4000-8000-00000000370b', '20000000-0000-4000-8000-0000000037b1', '40000000-0000-4000-8000-0000000037b4',
   'clock_in', now() - interval '1 hour', 'correction', '00000000-0000-4000-8000-000000003705', gen_random_uuid(), null);

insert into public.correction_requests (organization_id, employee_id, requested_by, kind, reason, status,
  created_at, decided_by, decided_at, decision_note)
values
  ('10000000-0000-4000-8000-00000000370a', '40000000-0000-4000-8000-000000003703', '00000000-0000-4000-8000-000000003703',
   'add', 'Walt was bij de dokter', 'approved', now() - interval '5 days', '00000000-0000-4000-8000-000000003701',
   now() - interval '4 days', 'Goed, Walt'),
  ('10000000-0000-4000-8000-00000000370b', '40000000-0000-4000-8000-0000000037b4', '00000000-0000-4000-8000-000000003704',
   'add', 'Wanda B reden', 'approved', now() - interval '5 days', '00000000-0000-4000-8000-000000003705',
   now() - interval '4 days', 'Prima');

insert into public.employee_pins (employee_id, organization_id, pin_hash, set_by) values
  ('40000000-0000-4000-8000-000000003791', '10000000-0000-4000-8000-00000000370a', crypt('1357', gen_salt('bf', 10)),
   '00000000-0000-4000-8000-000000003701'),
  ('40000000-0000-4000-8000-0000000037b4', '10000000-0000-4000-8000-00000000370b', crypt('2468', gen_salt('bf', 10)),
   '00000000-0000-4000-8000-000000003705');

insert into public.invitations (organization_id, email, role, employee_id, invited_by, status, user_id, membership_id) values
  ('10000000-0000-4000-8000-00000000370a', 'walt@example.test', 'employee', '40000000-0000-4000-8000-000000003703',
   '00000000-0000-4000-8000-000000003701', 'accepted', '00000000-0000-4000-8000-000000003703',
   '30000000-0000-4000-8000-000000003703'),
  ('10000000-0000-4000-8000-00000000370b', 'wanda@example.test', 'employee', '40000000-0000-4000-8000-0000000037b4',
   '00000000-0000-4000-8000-000000003705', 'accepted', '00000000-0000-4000-8000-000000003704',
   '30000000-0000-4000-8000-0000000037b4');
insert into public.invitations (organization_id, email, role, employee_id, invited_by, status, user_id, membership_id) values
  ('10000000-0000-4000-8000-00000000370a', 'ivo@example.test', 'employee', '40000000-0000-4000-8000-000000003793',
   '00000000-0000-4000-8000-000000003701', 'linked', '00000000-0000-4000-8000-000000003709',
   '30000000-0000-4000-8000-000000003709');
insert into public.invitations (organization_id, email, role, employee_id, invited_by) values
  ('10000000-0000-4000-8000-00000000370a', 'eva@example.test', 'employee', '40000000-0000-4000-8000-000000003791',
   '00000000-0000-4000-8000-000000003701');

insert into public.kiosk_devices (id, organization_id, site_id, name, created_by) values
  ('70000000-0000-4000-8000-0000000037a1', '10000000-0000-4000-8000-00000000370a', '20000000-0000-4000-8000-0000000037a1',
   'Ingang A', '00000000-0000-4000-8000-000000003701'),
  ('70000000-0000-4000-8000-0000000037b1', '10000000-0000-4000-8000-00000000370b', '20000000-0000-4000-8000-0000000037b1',
   'Ingang B', '00000000-0000-4000-8000-000000003705');

insert into public.org_modules (organization_id, module, enabled, config, updated_by) values
  ('10000000-0000-4000-8000-00000000370a', 'student', true, '{"contact": "Jan Peeters"}', '00000000-0000-4000-8000-000000003701'),
  ('10000000-0000-4000-8000-00000000370b', 'student', true, '{"x": 1}', '00000000-0000-4000-8000-000000003705');
insert into public.employee_module_data (organization_id, employee_id, module, data, updated_by) values
  ('10000000-0000-4000-8000-00000000370a', '40000000-0000-4000-8000-000000003703', 'interim', '{"agency": "Acme"}',
   '00000000-0000-4000-8000-000000003701');

insert into public.exports (organization_id, period_from, period_to, format_version, created_by, row_count,
  content_sha256, signature, signing_key_id, content)
select export.org::uuid, current_date - export.age, current_date - export.age, 'cloxa.export.v1',
  '00000000-0000-4000-8000-000000003701', 0, digest(convert_to('{}', 'UTF8'), 'sha256'),
  decode(repeat('ab', 64), 'hex'), 'anon-key', convert_to('{}', 'UTF8')
from (values
  ('10000000-0000-4000-8000-00000000370a', 10),
  ('10000000-0000-4000-8000-00000000370a', 20),
  ('10000000-0000-4000-8000-00000000370b', 10)
) as export (org, age);

insert into private.pilot_requests (company_name, vat_number, contact_name, email, employee_range, sector, organization_id) values
  ('Anon Org A', 'BE0123456749', 'Piet Contact', 'piet@example.test', '1-9', 'horeca', '10000000-0000-4000-8000-00000000370a'),
  ('Anon Org B', 'BE0234567873', 'Bea Contact', 'bea@example.test', '1-9', 'horeca', '10000000-0000-4000-8000-00000000370b');

-- Close A and C (the closing itself is P36's job; its own tests cover it).
do $$
begin
  perform private.close_organization('10000000-0000-4000-8000-00000000370a', 'Anon Org A', 'tester');
  perform private.close_organization('10000000-0000-4000-8000-00000000370c', 'Anon Org C', 'tester');
end;
$$;

-- Sessions after closing: the owner, Wanda (active in B) and Greta (no active membership anywhere else).
insert into auth.sessions (id, user_id) values
  ('50000000-0000-4000-8000-000000003701', '00000000-0000-4000-8000-000000003701'),
  ('50000000-0000-4000-8000-000000003704', '00000000-0000-4000-8000-000000003704'),
  ('50000000-0000-4000-8000-000000003706', '00000000-0000-4000-8000-000000003706'),
  ('50000000-0000-4000-8000-000000003709', '00000000-0000-4000-8000-000000003709');

-- GoTrue's own audit trail (e-mail, IP): one row per kind of payload, and one for a login that stays.
insert into auth.audit_log_entries (id, payload, ip_address) values
  (gen_random_uuid(), '{"actor_id": "00000000-0000-4000-8000-000000003703", "actor_username": "anon37-u3@example.test", "action": "login"}'::json, '203.0.113.7'),
  (gen_random_uuid(), '{"actor_username": "anon37-u2@example.test", "action": "login"}'::json, '203.0.113.8'),
  (gen_random_uuid(), '{"action": "user_signedup", "traits": {"user_id": "00000000-0000-4000-8000-000000003709"}}'::json, '203.0.113.9'),
  (gen_random_uuid(), '{"actor_id": "00000000-0000-4000-8000-000000003704", "actor_username": "anon37-u4@example.test", "action": "login"}'::json, '203.0.113.10');

-- Half-finished sign-ins (PKCE flow state): one for a login that goes, one for a login that stays.
insert into auth.flow_state (id, user_id, auth_code, code_challenge_method, code_challenge, provider_type, authentication_method)
values
  (gen_random_uuid(), '00000000-0000-4000-8000-000000003703', 'code-u3', 'plain', 'challenge', 'email', 'otp'),
  (gen_random_uuid(), '00000000-0000-4000-8000-000000003704', 'code-u4', 'plain', 'challenge', 'email', 'otp');

create temporary table snap (label text primary key, value text) on commit drop;

insert into snap
select 'clock_a', count(*)::text from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000370a';
insert into snap
select 'clock_b', count(*)::text from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000370b';
insert into snap
select 'audit_a', count(*)::text from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000370a';
insert into snap
select 'head_b_' || head.chain, encode(head.head_hash, 'hex') || ':' || head.length
from private.hash_chain_heads as head where head.organization_id = '10000000-0000-4000-8000-00000000370b';
insert into snap
select 'head_a_' || head.chain, encode(head.head_hash, 'hex') || ':' || head.length
from private.hash_chain_heads as head where head.organization_id = '10000000-0000-4000-8000-00000000370a';

-- Structure and grants -----------------------------------------------------------------------

select has_column('public', 'organizations', 'anonymised_at', 'organizations has anonymised_at');
select ok(
  not exists (
    select 1
    from unnest(array[
      'private.anonymising_now(uuid)',
      'private._release_login(uuid,uuid)',
      'private._scrub_employee_identity(uuid,date)',
      'private.anonymise_organization(uuid,timestamptz)',
      'private.run_org_anonymisation(timestamptz)',
      'private.anonymise_employee(uuid,date)'
    ]) as fn (signature)
    cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role)
    where has_function_privilege(api.role, fn.signature, 'EXECUTE')
  ),
  'no API role can run any anonymise function'
);
select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated', 'service_role']) as api (role)
    where has_table_privilege(api.role, 'private.anonymisation_bypass', 'SELECT,INSERT,UPDATE,DELETE')
  )
  and (select relrowsecurity from pg_class where oid = 'private.anonymisation_bypass'::regclass),
  'the bypass table has RLS and no grant to an API role'
);
select ok(
  has_function_privilege('service_role', 'public.rpc_admin_organization_status(uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.rpc_admin_organization_status(uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.rpc_admin_organization_status(uuid)', 'EXECUTE')
    and not has_function_privilege('public', 'public.rpc_admin_organization_status(uuid)', 'EXECUTE'),
  'the operator status is executable by service_role only'
);

-- While closed (inside the 30 days) the owner still reads -------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003701', interval '1 minute');
select ok(
  (select count(*) from public.employees where organization_id = '10000000-0000-4000-8000-00000000370a') > 0,
  'the owner still reads a closed organization during the grace period'
);
reset role;
select pg_temp.logout();

select is(
  (select state from public.rpc_admin_organization_status('10000000-0000-4000-8000-00000000370a')),
  'closed',
  'status of A: closed'
);
select is(
  (select state from public.rpc_admin_organization_status('10000000-0000-4000-8000-00000000370b')),
  'open',
  'status of B: open'
);

-- Day 29: nothing happens ---------------------------------------------------------------------------

select throws_ok(
  $$select private.anonymise_organization('10000000-0000-4000-8000-00000000370a', now() + interval '29 days')$$,
  '55000', 'grace_not_over', 'day 29: refused'
);
select is(
  (select count(*)::integer from private.closed_organizations_past_grace(now() + interval '29 days')),
  0,
  'day 29: nothing on the work list'
);
select is(
  (select private.run_org_anonymisation(now() + interval '29 days') ->> 'organizations_anonymised'),
  '0',
  'day 29: the nightly job does nothing'
);
select is(
  (select display_name from public.employees where id = '40000000-0000-4000-8000-000000003703'),
  'Walt Werkt',
  'day 29: names untouched'
);
select is(
  (select name from public.organizations where id = '10000000-0000-4000-8000-00000000370a'),
  'Anon Org A',
  'day 29: the organization name is untouched'
);
select throws_ok(
  $$select private.anonymise_organization('10000000-0000-4000-8000-00000000370b', now() + interval '31 days')$$,
  '55000', 'not_closed', 'an open organization is refused'
);
select throws_ok(
  $$select private.anonymise_organization('10000000-0000-4000-8000-0000000037ff', now() + interval '31 days')$$,
  '22023', 'organization_not_found', 'an unknown organization is refused'
);

-- A client cannot open the bypass ---------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003701', interval '1 minute');
select throws_ok(
  $$select private.anonymise_organization('10000000-0000-4000-8000-00000000370a', now() + interval '31 days')$$,
  '42501', null, 'a signed-in owner cannot run the anonymise function'
);
select throws_ok(
  $$insert into private.anonymisation_bypass (organization_id, xact_id)
    values ('10000000-0000-4000-8000-00000000370a', pg_current_xact_id())$$,
  '42501', null, 'a signed-in owner cannot write the bypass row'
);
select throws_ok(
  $$select private.run_org_anonymisation(now() + interval '31 days')$$,
  '42501', null, 'a signed-in owner cannot run the nightly job'
);
reset role;
select pg_temp.logout();

-- Neither a session setting nor the retention flags nor a bypass row of another transaction help.
set local cloxa.anonymising = 'on';
set local cloxa.purging_exports = 'on';
select throws_ok(
  $$update public.employees set display_name = 'Gewijzigd' where id = '40000000-0000-4000-8000-000000003703'$$,
  '55000', 'organization_closed', 'session settings do not open the write guard'
);
set local cloxa.anonymising = '';
set local cloxa.purging_exports = '';

insert into private.anonymisation_bypass (organization_id, xact_id)
values ('10000000-0000-4000-8000-00000000370a', '1'::xid8);
select throws_ok(
  $$update public.employees set display_name = 'Gewijzigd' where id = '40000000-0000-4000-8000-000000003703'$$,
  '55000', 'organization_closed', 'a bypass row written by another transaction does not open the guard'
);
select throws_ok(
  $$update public.organizations set name = 'Gewijzigd' where id = '10000000-0000-4000-8000-00000000370a'$$,
  '55000', 'organization_closed', 'nor does it open the organization row'
);
delete from private.anonymisation_bypass;

-- Day 31: A is anonymised ------------------------------------------------------------------------------

select is(
  (select array_agg(organization_id::text order by organization_id::text)
   from private.closed_organizations_past_grace(now() + interval '31 days')),
  array['10000000-0000-4000-8000-00000000370a', '10000000-0000-4000-8000-00000000370c'],
  'day 31: both closed organizations are on the work list'
);

insert into snap
select 'result', private.anonymise_organization('10000000-0000-4000-8000-00000000370a', now() + interval '31 days')::text;

select results_eq(
  $$select r ->> 'employees_anonymised', r ->> 'memberships_suspended', r ->> 'logins_deleted', r ->> 'sessions_revoked',
      r ->> 'invitations_anonymised', r ->> 'devices_scrubbed', r ->> 'sites_scrubbed', r ->> 'module_configs_cleared',
      r ->> 'exports_deleted', r ->> 'pilot_requests_deleted'
    from (select value::jsonb as r from snap where label = 'result') as result$$,
  $$values ('8', '3', '5', '1', '3', '1', '1', '1', '2', '1')$$,
  'the job reports what it did (counts only)'
);

select is(
  (select count(*)::integer from public.employees
   where organization_id = '10000000-0000-4000-8000-00000000370a'
     and (anonymised_at is null or display_name not like 'Voormalig medewerker %'
       or employee_code is not null or user_id is not null or active or left_at is null)),
  0,
  'every person of A lost name, code and login link, and is marked as having left'
);
select is(
  (select left_at from public.employees where id = '40000000-0000-4000-8000-000000003792'),
  date '2025-03-14',
  'an earlier leaver keeps their left date'
);
select is(
  (select count(*)::integer from public.employee_pins where organization_id = '10000000-0000-4000-8000-00000000370a'),
  0,
  'PIN hashes of A are gone'
);
select is(
  (select count(*)::integer from public.employee_pins where organization_id = '10000000-0000-4000-8000-00000000370b'),
  1,
  'the PIN of B stays'
);
select is(
  (select count(*)::integer from public.invitations
   where organization_id = '10000000-0000-4000-8000-00000000370a'
     and (status <> 'anonymised' or email not like '%@anoniem.invalid' or user_id is not null or membership_id is not null)),
  0,
  'invitations of A lost their e-mail and links'
);
select is(
  (select email || ':' || status from public.invitations where organization_id = '10000000-0000-4000-8000-00000000370b'),
  'wanda@example.test:accepted',
  'the invitation of B is untouched'
);
select is(
  (select count(*)::integer from public.correction_requests
   where organization_id = '10000000-0000-4000-8000-00000000370a'
     and (reason is not null or decision_note is not null)),
  0,
  'free-text reasons and notes of A are gone'
);
select is(
  (select reason from public.correction_requests where organization_id = '10000000-0000-4000-8000-00000000370b'),
  'Wanda B reden',
  'the reason of B stays'
);
select is(
  (select count(*)::integer from public.employee_module_data where organization_id = '10000000-0000-4000-8000-00000000370a'),
  0,
  'module data of A is gone'
);
select is(
  (select count(*)::integer from public.org_modules
   where organization_id = '10000000-0000-4000-8000-00000000370a' and config <> '{}'::jsonb),
  0,
  'module settings of A are cleared'
);
select is(
  (select config::text from public.org_modules where organization_id = '10000000-0000-4000-8000-00000000370b'),
  '{"x": 1}',
  'the module settings of B stay'
);
select is(
  (select count(*)::integer from public.exports where organization_id = '10000000-0000-4000-8000-00000000370a'),
  0,
  'signed exports of A (they hold names) are gone'
);
select is(
  (select count(*)::integer from public.exports where organization_id = '10000000-0000-4000-8000-00000000370b'),
  1,
  'the export of B stays'
);
select is(
  (select count(*)::integer from private.pilot_requests where organization_id = '10000000-0000-4000-8000-00000000370a'),
  0,
  'the pilot request (contact person) of A is gone'
);
select is(
  (select count(*)::integer from private.pilot_requests where organization_id = '10000000-0000-4000-8000-00000000370b'),
  1,
  'the pilot request of B stays'
);
select is(
  (select count(*)::integer from public.sites
   where organization_id = '10000000-0000-4000-8000-00000000370a' and (name not like 'Locatie %' or address is not null)),
  0,
  'site names and addresses of A are gone'
);
select is(
  (select name || ':' || address from public.sites where id = '20000000-0000-4000-8000-0000000037b1'),
  'Site B1:Straat B',
  'the site of B stays'
);
select is(
  (select count(*)::integer from public.kiosk_devices
   where organization_id = '10000000-0000-4000-8000-00000000370a' and name like 'Kiosk %' and status = 'revoked'),
  1,
  'the kiosk name of A is gone'
);
select is(
  (select name from public.kiosk_devices where id = '70000000-0000-4000-8000-0000000037b1'),
  'Ingang B',
  'the kiosk of B stays'
);
select ok(
  (select name like 'Geanonimiseerde organisatie %' and anonymised_at is not null and closed_at is not null
   from public.organizations where id = '10000000-0000-4000-8000-00000000370a'),
  'the organization name is gone and it is marked anonymised (still closed)'
);
select ok(
  (select name = 'Anon Org B' and anonymised_at is null
   from public.organizations where id = '10000000-0000-4000-8000-00000000370b'),
  'B is untouched'
);

-- Access is gone for everyone ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.memberships where organization_id = '10000000-0000-4000-8000-00000000370a'),
  0,
  'no membership of A is left'
);
select is(
  (select count(*)::integer from public.memberships where organization_id = '10000000-0000-4000-8000-00000000370b'),
  3,
  'the memberships of B stay'
);
select is(
  (select count(*)::integer from public.site_assignments
   where organization_id = '10000000-0000-4000-8000-00000000370a' and membership_id is not null),
  0,
  'site assignments of the removed memberships are gone'
);
select is(
  (select count(*)::integer from auth.users
   where id in ('00000000-0000-4000-8000-000000003701', '00000000-0000-4000-8000-000000003702',
                '00000000-0000-4000-8000-000000003703', '00000000-0000-4000-8000-000000003707')),
  0,
  'logins that only belonged to A are deleted (owner, admin, employee, admin without an employee row)'
);
select is(
  (select (select count(*)::integer from auth.users where id = '00000000-0000-4000-8000-000000003709'))
    + (select count(*)::integer from auth.sessions where user_id = '00000000-0000-4000-8000-000000003709'),
  0,
  'a login that only existed through a linked invitation is deleted, with its sessions'
);
select is(
  (select count(*)::integer from auth.audit_log_entries
   where payload ->> 'actor_id' = '00000000-0000-4000-8000-000000003703'
      or payload ->> 'actor_username' = 'anon37-u2@example.test'
      or payload -> 'traits' ->> 'user_id' = '00000000-0000-4000-8000-000000003709'),
  0,
  'the GoTrue audit rows (e-mail, IP) of deleted logins are gone'
);
select is(
  (select count(*)::integer from auth.audit_log_entries
   where payload ->> 'actor_id' = '00000000-0000-4000-8000-000000003704'),
  1,
  'the GoTrue audit rows of a login that stays are kept'
);
select is(
  (select count(*)::integer from auth.flow_state where user_id = '00000000-0000-4000-8000-000000003703'),
  0,
  'open sign-in flows of a deleted login are gone'
);
select is(
  (select count(*)::integer from auth.flow_state where user_id = '00000000-0000-4000-8000-000000003704'),
  1,
  'and those of a login that stays are kept'
);
select is(
  (select count(*)::integer from auth.users
   where id in ('00000000-0000-4000-8000-000000003704', '00000000-0000-4000-8000-000000003705',
                '00000000-0000-4000-8000-000000003706')),
  3,
  'logins with another membership stay'
);
select is(
  (select count(*)::integer from auth.sessions where user_id = '00000000-0000-4000-8000-000000003704'),
  1,
  'a login that is active in B keeps its session'
);
select is(
  (select count(*)::integer from auth.sessions where user_id = '00000000-0000-4000-8000-000000003706'),
  0,
  'a login with no active membership left is signed out'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003701', interval '1 minute');
select results_eq(
  $$select
      (select count(*)::integer from public.organizations where id = '10000000-0000-4000-8000-00000000370a'),
      (select count(*)::integer from public.employees where organization_id = '10000000-0000-4000-8000-00000000370a'),
      (select count(*)::integer from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000370a'),
      (select count(*)::integer from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000370a')$$,
  $$values (0, 0, 0, 0)$$,
  'the old owner reads and exports nothing of A any more'
);
select pg_temp.login('00000000-0000-4000-8000-000000003707', interval '1 minute');
select results_eq(
  $$select
      (select count(*)::integer from public.organizations where id = '10000000-0000-4000-8000-00000000370a'),
      (select count(*)::integer from public.employees where organization_id = '10000000-0000-4000-8000-00000000370a')$$,
  $$values (0, 0)$$,
  'the old admin without an employee row reads nothing of A either'
);
select pg_temp.login('00000000-0000-4000-8000-000000003704', interval '1 minute');
select ok(
  (select count(*) from public.employees where organization_id = '10000000-0000-4000-8000-00000000370a') = 0
    and (select count(*) from public.employees where organization_id = '10000000-0000-4000-8000-00000000370b') > 0,
  'a person who still works in B sees B and nothing of A'
);
reset role;
select pg_temp.logout();

-- Facts and hash chains stay ----------------------------------------------------------------------------

select is(
  (select count(*)::text from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000370a'),
  (select value from snap where label = 'clock_a'),
  'no clock event of A was deleted or added'
);
select is(
  (select count(*)::integer from public.clock_events
   where organization_id = '10000000-0000-4000-8000-00000000370a' and geo is not null),
  1,
  'the clock-in point stays: it is part of the hash input'
);
select results_eq(
  $$select private.verify_clock_chain('10000000-0000-4000-8000-00000000370a'),
      private.verify_audit_chain('10000000-0000-4000-8000-00000000370a')$$,
  $$values (null::uuid, null::uuid)$$,
  'both hash chains of A still verify'
);
select is(
  (select encode(head_hash, 'hex') || ':' || length from private.hash_chain_heads
   where organization_id = '10000000-0000-4000-8000-00000000370a' and chain = 'clock_events'),
  (select value from snap where label = 'head_a_clock_events'),
  'the clock chain of A did not move at all'
);
select is(
  (select count(*)::text from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000370a'),
  ((select value::integer from snap where label = 'audit_a') + 1)::text,
  'exactly one audit row was appended'
);
select is(
  (select action from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000370a'
   order by created_at desc, id limit 1),
  'organization.anonymised',
  'it is organization.anonymised'
);
select ok(
  (select not exists (select 1 from jsonb_each(metadata) as entry where jsonb_typeof(entry.value) <> 'number')
   from public.audit_log
   where organization_id = '10000000-0000-4000-8000-00000000370a' and action = 'organization.anonymised'),
  'its metadata is counts only'
);
select results_eq(
  $$select private.verify_clock_chain('10000000-0000-4000-8000-00000000370b'),
      private.verify_audit_chain('10000000-0000-4000-8000-00000000370b')$$,
  $$values (null::uuid, null::uuid)$$,
  'both hash chains of B still verify'
);
select is(
  (select string_agg(head.chain || ':' || encode(head.head_hash, 'hex') || ':' || head.length, ',' order by head.chain)
   from private.hash_chain_heads as head where head.organization_id = '10000000-0000-4000-8000-00000000370b'),
  (select string_agg(replace(snap.label, 'head_b_', '') || ':' || snap.value, ',' order by replace(snap.label, 'head_b_', ''))
   from snap where snap.label like 'head_b_%'),
  'the chain heads of B did not move'
);
select is(
  (select count(*)::integer from public.employees
   where organization_id = '10000000-0000-4000-8000-00000000370b'
     and display_name in ('Wanda in B', 'Bea Owner B', 'Greta in B') and anonymised_at is null),
  3,
  'the people of B are untouched'
);
select is(
  (select count(*)::text from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000370b'),
  (select value from snap where label = 'clock_b'),
  'the clock events of B are untouched'
);
select is(
  (select count(*)::integer from private.anonymisation_bypass),
  0,
  'the bypass row is gone again'
);
select throws_ok(
  $$update public.employees set display_name = 'Gewijzigd' where id = '40000000-0000-4000-8000-000000003703'$$,
  '55000', 'organization_closed', 'A is closed for writes again after the job'
);
select throws_ok(
  $$insert into public.sites (organization_id, name) values ('10000000-0000-4000-8000-00000000370a', 'Nieuw')$$,
  '55000', 'organization_closed', 'nothing new can be written into A'
);

-- Safe to run again ---------------------------------------------------------------------------------------

select is(
  (select private.anonymise_organization('10000000-0000-4000-8000-00000000370a', now() + interval '31 days') ->> 'already_anonymised'),
  'true',
  'a second run changes nothing'
);
select is(
  (select count(*)::text from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000370a'),
  ((select value::integer from snap where label = 'audit_a') + 1)::text,
  'and writes no second audit row'
);
select is(
  (select array_agg(organization_id::text) from private.closed_organizations_past_grace(now() + interval '31 days')),
  array['10000000-0000-4000-8000-00000000370c'],
  'A left the work list; C is the only one on it'
);

-- The nightly job ------------------------------------------------------------------------------------------

select results_eq(
  $$select r ->> 'organizations_anonymised', r ->> 'organizations_failed'
    from (select private.run_org_anonymisation(now() + interval '31 days') as r) as result$$,
  $$values ('1', '0')$$,
  'the nightly job anonymises the next closed organization'
);
select ok(
  (select name like 'Geanonimiseerde organisatie %' and anonymised_at is not null
   from public.organizations where id = '10000000-0000-4000-8000-00000000370c')
    and (select display_name like 'Voormalig medewerker %' from public.employees
         where id = '40000000-0000-4000-8000-0000000037c8')
    and not exists (select 1 from auth.users where id = '00000000-0000-4000-8000-000000003708'),
  'C: organization, person and login are anonymised by the job'
);
select results_eq(
  $$select r ->> 'organizations_anonymised', r ->> 'organizations_failed'
    from (select private.run_org_anonymisation(now() + interval '31 days') as r) as result$$,
  $$values ('0', '0')$$,
  'a second night finds nothing to do'
);
select is(
  (select state from public.rpc_admin_organization_status('10000000-0000-4000-8000-00000000370a')),
  'anonymised',
  'status of A: anonymised'
);
select is(
  (select anonymised_at is not null from public.rpc_admin_organization_status('10000000-0000-4000-8000-00000000370a')),
  true,
  'the status shows when'
);

-- A failing organization rolls back completely and is logged --------------------------------------------

insert into public.organizations (id, name) values ('10000000-0000-4000-8000-00000000370d', 'Anon Org D');
insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000037d1', '10000000-0000-4000-8000-00000000370d', 'Site D1');
insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-0000000037d1', '10000000-0000-4000-8000-00000000370d', null, 'Dirk Fout');
do $$
begin
  perform private.close_organization('10000000-0000-4000-8000-00000000370d', 'Anon Org D', 'tester');
end;
$$;

-- Fails late (when the sites are scrubbed), after the person was already scrubbed.
create function public.p37_fail_on_site() returns trigger language plpgsql as $$
begin
  raise exception 'p37 test failure';
end;
$$;
create trigger zz_p37_fail before update on public.sites
  for each row when (old.organization_id = '10000000-0000-4000-8000-00000000370d')
  execute function public.p37_fail_on_site();

select results_eq(
  $$select r ->> 'organizations_anonymised', r ->> 'organizations_failed'
    from (select private.run_org_anonymisation(now() + interval '31 days') as r) as result$$,
  $$values ('0', '1')$$,
  'a failing organization is counted as failed, the job carries on'
);
select is(
  (select display_name from public.employees where id = '40000000-0000-4000-8000-0000000037d1'),
  'Dirk Fout',
  'its work was rolled back (the person was scrubbed before the failure)'
);
select ok(
  (select anonymised_at is null and name = 'Anon Org D' from public.organizations
   where id = '10000000-0000-4000-8000-00000000370d')
    and not exists (select 1 from private.anonymisation_bypass),
  'the organization is not marked anonymised and the bypass row was rolled back with it'
);
select is(
  (select count(*)::integer from public.audit_log
   where organization_id = '10000000-0000-4000-8000-00000000370d' and action = 'organization.anonymise_failed'),
  1,
  'the failure is logged once, counts only'
);
select throws_ok(
  $$update public.employees set display_name = 'Gewijzigd' where id = '40000000-0000-4000-8000-0000000037d1'$$,
  '55000', 'organization_closed', 'and the organization is still closed for writes'
);

drop trigger zz_p37_fail on public.sites;
select results_eq(
  $$select r ->> 'organizations_anonymised', r ->> 'organizations_failed'
    from (select private.run_org_anonymisation(now() + interval '31 days') as r) as result$$,
  $$values ('1', '0')$$,
  'the next night retries it and succeeds'
);

-- Retention is unchanged -----------------------------------------------------------------------------------

select is(
  private.anonymise_employee('40000000-0000-4000-8000-0000000037b4', (current_date - interval '6 years')::date),
  false,
  'retention still refuses someone who is active'
);
select is(
  private.anonymise_employee('40000000-0000-4000-8000-0000000037b5', (current_date - interval '4 years')::date),
  false,
  'retention still keeps its 5-year floor'
);
select is(
  (select count(*)::integer from public.employees
   where organization_id = '10000000-0000-4000-8000-00000000370b' and anonymised_at is not null),
  0,
  'retention touched nobody in B'
);

select * from finish();
rollback;
