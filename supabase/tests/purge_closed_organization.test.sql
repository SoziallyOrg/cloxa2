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

-- Rows of one organization over every table that carries its id.
create function pg_temp.rows_of(p_org uuid) returns bigint language sql as $$
  select (select count(*) from public.clock_events where organization_id = p_org)
    + (select count(*) from public.audit_log where organization_id = p_org)
    + (select count(*) from public.correction_requests where organization_id = p_org)
    + (select count(*) from public.schedules where organization_id = p_org)
    + (select count(*) from public.exports where organization_id = p_org)
    + (select count(*) from public.employees where organization_id = p_org)
    + (select count(*) from public.memberships where organization_id = p_org)
    + (select count(*) from public.sites where organization_id = p_org)
    + (select count(*) from public.kiosk_devices where organization_id = p_org)
    + (select count(*) from public.invitations where organization_id = p_org)
    + (select count(*) from public.site_assignments where organization_id = p_org)
    + (select count(*) from public.employee_pins where organization_id = p_org)
    + (select count(*) from public.employee_module_data where organization_id = p_org)
    + (select count(*) from public.org_modules where organization_id = p_org)
    + (select count(*) from private.hash_chain_heads where organization_id = p_org)
    + (select count(*) from private.integrity_checks where organization_id = p_org)
    + (select count(*) from private.integrity_walks where organization_id = p_org)
    + (select count(*) from private.pilot_requests where organization_id = p_org)
    + (select count(*) from private.kiosk_pairing_codes where organization_id = p_org);
$$;

select plan(51);

-- Fixtures (rolled back). Org A: closed, anonymised, purged in this test. Org B: open, the other tenant.
-- Org C: closed but not anonymised. Org D: closed and anonymised, its purge fails once.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000038' || lpad(n::text, 2, '0'))::uuid, 'purge38-u' || n || '@example.test'
from generate_series(1, 4) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000380a', 'Purge Org A'),
  ('10000000-0000-4000-8000-00000000380b', 'Purge Org B'),
  ('10000000-0000-4000-8000-00000000380c', 'Purge Org C'),
  ('10000000-0000-4000-8000-00000000380d', 'Purge Org D');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000038a1', '10000000-0000-4000-8000-00000000380a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000038b1', '10000000-0000-4000-8000-00000000380b', 'Site B1'),
  ('20000000-0000-4000-8000-0000000038d1', '10000000-0000-4000-8000-00000000380d', 'Site D1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000003801', '10000000-0000-4000-8000-00000000380a', '00000000-0000-4000-8000-000000003801', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000003802', '10000000-0000-4000-8000-00000000380b', '00000000-0000-4000-8000-000000003802', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000003803', '10000000-0000-4000-8000-00000000380c', '00000000-0000-4000-8000-000000003803', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000003804', '10000000-0000-4000-8000-00000000380d', '00000000-0000-4000-8000-000000003804', 'owner', 'active');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000003801', '10000000-0000-4000-8000-00000000380a', '00000000-0000-4000-8000-000000003801', 'Olga Owner'),
  ('40000000-0000-4000-8000-000000003891', '10000000-0000-4000-8000-00000000380a', null, 'Walt Werkt'),
  ('40000000-0000-4000-8000-000000003802', '10000000-0000-4000-8000-00000000380b', '00000000-0000-4000-8000-000000003802', 'Bea Owner B'),
  ('40000000-0000-4000-8000-000000003892', '10000000-0000-4000-8000-00000000380b', null, 'Bram in B'),
  ('40000000-0000-4000-8000-000000003803', '10000000-0000-4000-8000-00000000380c', '00000000-0000-4000-8000-000000003803', 'Cleo Owner C'),
  ('40000000-0000-4000-8000-000000003804', '10000000-0000-4000-8000-00000000380d', '00000000-0000-4000-8000-000000003804', 'Dirk Owner D');

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000380a', '20000000-0000-4000-8000-0000000038a1', '40000000-0000-4000-8000-000000003891', null),
  ('10000000-0000-4000-8000-00000000380b', '20000000-0000-4000-8000-0000000038b1', '40000000-0000-4000-8000-000000003892', null);

-- A request and an event that refers to it, an event and the void that supersedes it.
insert into public.correction_requests (id, organization_id, employee_id, requested_by, kind, reason, status,
  created_at, decided_by, decided_at, decision_note)
values
  ('60000000-0000-4000-8000-000000003801', '10000000-0000-4000-8000-00000000380a', '40000000-0000-4000-8000-000000003891',
   '00000000-0000-4000-8000-000000003801', 'add', 'Walt was bij de dokter', 'approved', now() - interval '5 days',
   '00000000-0000-4000-8000-000000003801', now() - interval '4 days', 'Goed'),
  ('60000000-0000-4000-8000-000000003802', '10000000-0000-4000-8000-00000000380b', '40000000-0000-4000-8000-000000003892',
   '00000000-0000-4000-8000-000000003802', 'add', 'Bram reden', 'approved', now() - interval '5 days',
   '00000000-0000-4000-8000-000000003802', now() - interval '4 days', 'Prima');

insert into public.clock_events (id, organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id,
  idempotency_key, correction_id)
values
  ('70000000-0000-4000-8000-000000003801', '10000000-0000-4000-8000-00000000380a', '20000000-0000-4000-8000-0000000038a1',
   '40000000-0000-4000-8000-000000003891', 'clock_in', now() - interval '2 days', 'correction',
   '00000000-0000-4000-8000-000000003801', gen_random_uuid(), '60000000-0000-4000-8000-000000003801'),
  ('70000000-0000-4000-8000-000000003802', '10000000-0000-4000-8000-00000000380a', '20000000-0000-4000-8000-0000000038a1',
   '40000000-0000-4000-8000-000000003891', 'clock_in', now() - interval '1 day', 'correction',
   '00000000-0000-4000-8000-000000003801', gen_random_uuid(), null),
  ('70000000-0000-4000-8000-000000003803', '10000000-0000-4000-8000-00000000380b', '20000000-0000-4000-8000-0000000038b1',
   '40000000-0000-4000-8000-000000003892', 'clock_in', now() - interval '1 day', 'correction',
   '00000000-0000-4000-8000-000000003802', gen_random_uuid(), null);
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id,
  idempotency_key, supersedes_event_id)
values ('10000000-0000-4000-8000-00000000380a', '20000000-0000-4000-8000-0000000038a1',
  '40000000-0000-4000-8000-000000003891', 'void', now() - interval '1 day', 'correction',
  '00000000-0000-4000-8000-000000003801', gen_random_uuid(), '70000000-0000-4000-8000-000000003802');

insert into public.schedules (organization_id, employee_id, version, valid_from, pattern, created_by) values
  ('10000000-0000-4000-8000-00000000380a', '40000000-0000-4000-8000-000000003891', 1, current_date, '{}', '00000000-0000-4000-8000-000000003801'),
  ('10000000-0000-4000-8000-00000000380b', '40000000-0000-4000-8000-000000003892', 1, current_date, '{}', '00000000-0000-4000-8000-000000003802');

insert into public.employee_pins (employee_id, organization_id, pin_hash, set_by) values
  ('40000000-0000-4000-8000-000000003891', '10000000-0000-4000-8000-00000000380a', crypt('1357', gen_salt('bf', 10)),
   '00000000-0000-4000-8000-000000003801'),
  ('40000000-0000-4000-8000-000000003892', '10000000-0000-4000-8000-00000000380b', crypt('2468', gen_salt('bf', 10)),
   '00000000-0000-4000-8000-000000003802');

insert into public.invitations (organization_id, email, role, employee_id, invited_by) values
  ('10000000-0000-4000-8000-00000000380a', 'walt@example.test', 'employee', '40000000-0000-4000-8000-000000003891',
   '00000000-0000-4000-8000-000000003801'),
  ('10000000-0000-4000-8000-00000000380b', 'bram@example.test', 'employee', '40000000-0000-4000-8000-000000003892',
   '00000000-0000-4000-8000-000000003802');

insert into public.kiosk_devices (id, organization_id, site_id, name, created_by) values
  ('80000000-0000-4000-8000-0000000038a1', '10000000-0000-4000-8000-00000000380a', '20000000-0000-4000-8000-0000000038a1',
   'Ingang A', '00000000-0000-4000-8000-000000003801'),
  ('80000000-0000-4000-8000-0000000038b1', '10000000-0000-4000-8000-00000000380b', '20000000-0000-4000-8000-0000000038b1',
   'Ingang B', '00000000-0000-4000-8000-000000003802');

insert into public.org_modules (organization_id, module, enabled, config, updated_by) values
  ('10000000-0000-4000-8000-00000000380a', 'student', true, '{"x": 1}', '00000000-0000-4000-8000-000000003801'),
  ('10000000-0000-4000-8000-00000000380b', 'student', true, '{"x": 1}', '00000000-0000-4000-8000-000000003802');
insert into public.employee_module_data (organization_id, employee_id, module, data, updated_by) values
  ('10000000-0000-4000-8000-00000000380a', '40000000-0000-4000-8000-000000003891', 'interim', '{"agency": "Acme"}',
   '00000000-0000-4000-8000-000000003801'),
  ('10000000-0000-4000-8000-00000000380b', '40000000-0000-4000-8000-000000003892', 'interim', '{"agency": "Acme"}',
   '00000000-0000-4000-8000-000000003802');

insert into public.exports (organization_id, period_from, period_to, format_version, created_by, row_count,
  content_sha256, signature, signing_key_id, content)
select export.org::uuid, current_date - 10, current_date - 10, 'cloxa.export.v1',
  '00000000-0000-4000-8000-000000003801', 0, digest(convert_to('{}', 'UTF8'), 'sha256'),
  decode(repeat('ab', 64), 'hex'), 'purge-key', convert_to('{}', 'UTF8')
from (values ('10000000-0000-4000-8000-00000000380a'), ('10000000-0000-4000-8000-00000000380b')) as export (org);

insert into private.pilot_requests (company_name, vat_number, contact_name, email, employee_range, sector, organization_id) values
  ('Purge Org A', 'BE0123456749', 'Piet Contact', 'piet@example.test', '1-9', 'horeca', '10000000-0000-4000-8000-00000000380a'),
  ('Purge Org B', 'BE0234567873', 'Bea Contact', 'bea@example.test', '1-9', 'horeca', '10000000-0000-4000-8000-00000000380b');

-- Baselines the integrity check would have written.
insert into private.integrity_checks (organization_id, chain, length) values
  ('10000000-0000-4000-8000-00000000380a', 'clock_events', 3),
  ('10000000-0000-4000-8000-00000000380b', 'clock_events', 1);
insert into private.integrity_walks (organization_id, chain, started_at, last_hash, visited) values
  ('10000000-0000-4000-8000-00000000380a', 'clock_events', now(), private.chain_genesis(), 0),
  ('10000000-0000-4000-8000-00000000380b', 'clock_events', now(), private.chain_genesis(), 0);

-- Close A, C, D; anonymise A and D (the earlier steps have their own tests).
do $$
begin
  perform private.close_organization('10000000-0000-4000-8000-00000000380a', 'Purge Org A', 'tester');
  perform private.close_organization('10000000-0000-4000-8000-00000000380c', 'Purge Org C', 'tester');
  perform private.close_organization('10000000-0000-4000-8000-00000000380d', 'Purge Org D', 'tester');
  perform private.anonymise_organization('10000000-0000-4000-8000-00000000380a', now() + interval '31 days');
  perform private.anonymise_organization('10000000-0000-4000-8000-00000000380d', now() + interval '31 days');
end;
$$;

-- Org B needs an audit row: a delete that matches nothing would prove nothing.
select private.write_audit('10000000-0000-4000-8000-00000000380b', 'organization.created', 'organization', '10000000-0000-4000-8000-00000000380b');

create temporary table snap (label text primary key, value text) on commit drop;
insert into snap select 'rows_a', pg_temp.rows_of('10000000-0000-4000-8000-00000000380a')::text;
insert into snap select 'rows_b', pg_temp.rows_of('10000000-0000-4000-8000-00000000380b')::text;
insert into snap select 'clock_a', count(*)::text from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000380a';
insert into snap
select 'head_b_' || head.chain, encode(head.head_hash, 'hex') || ':' || head.length
from private.hash_chain_heads as head where head.organization_id = '10000000-0000-4000-8000-00000000380b';

-- Structure and grants ------------------------------------------------------------------------------

select has_column('public', 'organizations', 'purged_at', 'organizations has purged_at');
select ok(
  not exists (
    select 1
    from unnest(array[
      'private.purge_organization(uuid,timestamptz)',
      'private.run_org_purge(timestamptz)',
      'private.purging_now(uuid)',
      'private.closed_organizations_past_purge(timestamptz)',
      'private.closed_purge_at(timestamptz)'
    ]) as fn (signature)
    cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role)
    where has_function_privilege(api.role, fn.signature, 'EXECUTE')
  ),
  'no API role can run any purge function'
);
select ok(
  not exists (
    select 1
    from unnest(array['private.purge_bypass', 'private.purge_log']) as tbl (name)
    cross join unnest(array['anon', 'authenticated', 'service_role']) as api (role)
    where has_table_privilege(api.role, tbl.name, 'SELECT,INSERT,UPDATE,DELETE')
  )
  and (select bool_and(relrowsecurity) from pg_class
       where oid in ('private.purge_bypass'::regclass, 'private.purge_log'::regclass)),
  'the bypass and log tables have RLS and no grant to an API role'
);
select is(
  (select purge_at::date from public.rpc_admin_organization_status('10000000-0000-4000-8000-00000000380a')),
  (select ((closed_at at time zone 'UTC') + interval '1 year')::date from public.organizations
   where id = '10000000-0000-4000-8000-00000000380a'),
  'the status shows the purge date: one year after closing'
);

-- Before the day --------------------------------------------------------------------------------------

select throws_ok(
  $$select private.purge_organization('10000000-0000-4000-8000-00000000380a', now() + interval '364 days')$$,
  '55000', 'retention_not_over', 'day 364: refused'
);
select is(
  (select count(*)::integer from private.closed_organizations_past_purge(now() + interval '364 days')),
  0,
  'day 364: nothing on the work list'
);
select is(
  (select private.run_org_purge(now() + interval '364 days') ->> 'organizations_purged'),
  '0',
  'day 364: the nightly job does nothing'
);
select is(
  pg_temp.rows_of('10000000-0000-4000-8000-00000000380a')::text,
  (select value from snap where label = 'rows_a'),
  'day 364: not one row of A is gone'
);
select throws_ok(
  $$select private.purge_organization('10000000-0000-4000-8000-00000000380c', now() + interval '366 days')$$,
  '55000', 'not_anonymised', 'a closed organization that was not anonymised first is refused'
);
select throws_ok(
  $$select private.purge_organization('10000000-0000-4000-8000-00000000380b', now() + interval '366 days')$$,
  '55000', 'not_anonymised', 'an open organization is refused'
);
select throws_ok(
  $$select private.purge_organization('10000000-0000-4000-8000-0000000038ff', now() + interval '366 days')$$,
  '22023', 'organization_not_found', 'an unknown organization is refused'
);
select is(
  (select array_agg(organization_id::text order by organization_id::text)
   from private.closed_organizations_past_purge(now() + interval '366 days')),
  array['10000000-0000-4000-8000-00000000380a', '10000000-0000-4000-8000-00000000380d'],
  'day 366: the anonymised ones are on the work list, C (not anonymised) is not'
);

-- A client cannot purge or open the bypass ---------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003802', interval '1 minute');
select throws_ok(
  $$select private.purge_organization('10000000-0000-4000-8000-00000000380b', now() + interval '366 days')$$,
  '42501', null, 'a signed-in owner cannot call the purge'
);
select throws_ok(
  $$select private.run_org_purge(now() + interval '366 days')$$,
  '42501', null, 'a signed-in owner cannot run the nightly job'
);
select throws_ok(
  $$insert into private.purge_bypass (organization_id, xact_id)
    values ('10000000-0000-4000-8000-00000000380a', pg_current_xact_id())$$,
  '42501', null, 'a signed-in owner cannot write the bypass row'
);
select throws_ok(
  $$delete from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000380b'$$,
  '42501', null, 'a signed-in owner cannot delete facts'
);
reset role;
select pg_temp.logout();

-- The bypass opens deletes of that one organization and nothing else ------------------------------------------

insert into private.purge_bypass (organization_id, xact_id)
values ('10000000-0000-4000-8000-00000000380a', '1'::xid8);
select throws_ok(
  $$delete from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000380a'$$,
  '55000', 'organization_closed', 'a bypass row of another transaction opens nothing (closed-organization guard)'
);
select throws_ok(
  $$delete from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000380a'$$,
  '55000', 'audit_log is append-only', 'nor the append-only trigger'
);
delete from private.purge_bypass;

insert into private.anonymisation_bypass (organization_id, xact_id)
values ('10000000-0000-4000-8000-00000000380a', pg_current_xact_id());
select throws_ok(
  $$delete from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000380a'$$,
  '55000', 'audit_log is append-only', 'the anonymise bypass does not open the append-only triggers'
);
delete from private.anonymisation_bypass;

insert into private.purge_bypass (organization_id, xact_id)
values ('10000000-0000-4000-8000-00000000380a', pg_current_xact_id());
select throws_ok(
  $$update public.audit_log set action = 'x.y' where organization_id = '10000000-0000-4000-8000-00000000380a'$$,
  '55000', 'audit_log is append-only', 'the purge bypass does not open UPDATE of a chained row'
);
select throws_ok(
  $$update public.clock_events set type = 'clock_out' where organization_id = '10000000-0000-4000-8000-00000000380a'$$,
  '55000', 'organization_closed', 'nor UPDATE of a clock event (closed-organization guard)'
);
select throws_ok(
  $$delete from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000380b'$$,
  '55000', 'clock_events is append-only', 'nor a delete in another organization'
);
select throws_ok(
  $$delete from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000380b'$$,
  '55000', 'audit_log is append-only', 'nor an audit delete in another organization'
);
select throws_ok(
  $$update public.employees set display_name = 'Gewijzigd' where organization_id = '10000000-0000-4000-8000-00000000380a'$$,
  '55000', 'organization_closed', 'nor an update of the closed organization'
);
select throws_ok(
  $$insert into public.sites (organization_id, name) values ('10000000-0000-4000-8000-00000000380a', 'Nieuw')$$,
  '55000', 'organization_closed', 'nor an insert'
);
delete from private.purge_bypass;

-- The exact boundary: one second before is refused, exactly at it is purged ---------------------------------------

select throws_ok(
  $$select private.purge_organization('10000000-0000-4000-8000-00000000380a',
      (select private.closed_purge_at(closed_at) - interval '1 second' from public.organizations
       where id = '10000000-0000-4000-8000-00000000380a'))$$,
  '55000', 'retention_not_over', 'one second before the end of the year: refused'
);

-- Day 366: A is deleted ----------------------------------------------------------------------------------------

insert into snap
select 'result', private.purge_organization('10000000-0000-4000-8000-00000000380a',
  (select private.closed_purge_at(closed_at) from public.organizations where id = '10000000-0000-4000-8000-00000000380a'))::text;

select is(
  pg_temp.rows_of('10000000-0000-4000-8000-00000000380a'),
  0::bigint,
  'not one row is left of A in any tenant table'
);
select ok(
  (select name is null and closed_by is null and purged_at is not null and anonymised_at is not null
     and closed_at is not null and settings = '{"location_capture": "off", "retention_years": 5}'::jsonb
   from public.organizations where id = '10000000-0000-4000-8000-00000000380a'),
  'the tombstone has dates and an id, no name and no operator label'
);
select results_eq(
  $$select r ->> 'already_purged', r ->> 'clock_events', r ->> 'kiosk_devices', r ->> 'exports', r ->> 'pilot_requests'
    from (select value::jsonb as r from snap where label = 'result') as result$$,
  $$select 'false', (select value from snap where label = 'clock_a'), '1', '0', '0'$$,
  'the result is counts per table (exports and the pilot request went with the anonymising)'
);
select is(
  (select (counts ->> 'clock_events') || ':' || organization_id::text from private.purge_log
   where organization_id = '10000000-0000-4000-8000-00000000380a'),
  (select value from snap where label = 'clock_a') || ':10000000-0000-4000-8000-00000000380a',
  'the purge is recorded once in the operator log, counts only'
);
select is(
  (select count(*)::integer from private.purge_bypass) + (select count(*)::integer from private.anonymisation_bypass),
  0,
  'no bypass row is left'
);
select throws_ok(
  $$insert into public.sites (organization_id, name) values ('10000000-0000-4000-8000-00000000380a', 'Nieuw')$$,
  '55000', 'organization_closed', 'the tombstone still refuses writes into the organization'
);
select throws_ok(
  $$update public.organizations set name = 'Terug' where id = '10000000-0000-4000-8000-00000000380a'$$,
  '55000', 'organization_closed', 'and cannot be given a name again'
);

-- The other tenant ------------------------------------------------------------------------------------------------

select is(
  pg_temp.rows_of('10000000-0000-4000-8000-00000000380b')::text,
  (select value from snap where label = 'rows_b'),
  'not one row of B changed'
);
select results_eq(
  $$select private.verify_clock_chain('10000000-0000-4000-8000-00000000380b'),
      private.verify_audit_chain('10000000-0000-4000-8000-00000000380b')$$,
  $$values (null::uuid, null::uuid)$$,
  'both hash chains of B still verify'
);
select is(
  (select string_agg(head.chain || ':' || encode(head.head_hash, 'hex') || ':' || head.length, ',' order by head.chain)
   from private.hash_chain_heads as head where head.organization_id = '10000000-0000-4000-8000-00000000380b'),
  (select string_agg(replace(label, 'head_b_', '') || ':' || value, ',' order by label)
   from snap where label like 'head_b_%'),
  'the chain heads of B did not move'
);
select is(
  (select name from public.organizations where id = '10000000-0000-4000-8000-00000000380b'),
  'Purge Org B',
  'B keeps its name'
);

-- Safe to run again, and the integrity check skips the tombstone -------------------------------------------------

select is(
  (select private.purge_organization('10000000-0000-4000-8000-00000000380a', now() + interval '366 days') ->> 'already_purged'),
  'true',
  'a second purge changes nothing'
);
select is(
  (select count(*)::integer from private.purge_log where organization_id = '10000000-0000-4000-8000-00000000380a'),
  1,
  'and logs nothing twice'
);
select lives_ok($$select private.run_integrity_check()$$, 'the integrity check still runs green');
select is(
  (select count(*)::integer from private.integrity_checks where organization_id = '10000000-0000-4000-8000-00000000380a'),
  0,
  'and writes no baseline rows for the tombstone'
);
select is(
  (select state || ':' || (name is null)::text
   from public.rpc_admin_organization_status('10000000-0000-4000-8000-00000000380a')),
  'purged:true',
  'the operator status says purged and shows no name'
);

-- A failing purge rolls back completely and is logged --------------------------------------------------------------

create function public.p38_fail_on_site() returns trigger language plpgsql as $$
begin
  raise exception 'p38 test failure';
end;
$$;
create trigger zz_p38_fail before delete on public.sites
  for each row when (old.organization_id = '10000000-0000-4000-8000-00000000380d')
  execute function public.p38_fail_on_site();

select results_eq(
  $$select r ->> 'organizations_purged', r ->> 'organizations_failed'
    from (select private.run_org_purge(now() + interval '366 days') as r) as result$$,
  $$values ('0', '1')$$,
  'a failing purge is counted and the job carries on'
);
select ok(
  (select purged_at is null and name is not null from public.organizations where id = '10000000-0000-4000-8000-00000000380d')
    and (select count(*) from public.employees where organization_id = '10000000-0000-4000-8000-00000000380d') = 1
    and (select count(*) from public.audit_log
         where organization_id = '10000000-0000-4000-8000-00000000380d' and action = 'organization.closed') = 1
    and not exists (select 1 from private.purge_bypass)
    and not exists (select 1 from private.purge_log where organization_id = '10000000-0000-4000-8000-00000000380d'),
  'everything before the failure was rolled back, the bypass row too'
);
select is(
  (select count(*)::integer from public.audit_log
   where organization_id = '10000000-0000-4000-8000-00000000380d' and action = 'organization.purge_failed'),
  1,
  'the failure is logged once, counts only'
);
drop trigger zz_p38_fail on public.sites;
select results_eq(
  $$select r ->> 'organizations_purged', r ->> 'organizations_failed'
    from (select private.run_org_purge(now() + interval '366 days') as r) as result$$,
  $$values ('1', '0')$$,
  'the next night retries it and succeeds'
);
select is(
  pg_temp.rows_of('10000000-0000-4000-8000-00000000380d'),
  0::bigint,
  'D is deleted too'
);
select is(
  (select count(*)::integer from private.purge_log),
  2,
  'two purges are in the operator log'
);

-- Failures become visible: the integrity check reports work that is more than 3 days overdue -------------------

insert into public.organizations (id, name, closed_at, closed_by) values
  ('10000000-0000-4000-8000-00000000380e', 'Net te laat', now() - interval '31 days', 'tester');
select lives_ok(
  $$select private.run_integrity_check()$$,
  'anonymising that was due a day ago is not a problem yet'
);

insert into public.organizations (id, name, closed_at, closed_by) values
  ('10000000-0000-4000-8000-00000000380f', 'Niet anoniem', now() - interval '45 days', 'tester');
insert into public.organizations (id, name, closed_at, closed_by, anonymised_at) values
  ('10000000-0000-4000-8000-000000003810', 'Niet gewist', now() - interval '400 days', 'tester', now() - interval '300 days');
select throws_like(
  $$select private.run_integrity_check()$$,
  '%integrity check failed%organization 10000000-0000-4000-8000-00000000380f is still not anonymised 3 days after it was due%',
  'an organization still not anonymised 3 days after its due date fails the check (id only)'
);
select throws_like(
  $$select private.run_integrity_check()$$,
  '%organization 10000000-0000-4000-8000-000000003810 is still not purged 3 days after it was due%',
  'and so does one still not purged'
);

select * from finish();
rollback;
