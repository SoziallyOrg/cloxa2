begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

select plan(12);

-- Grants and schedule -------------------------------------------------------------------------

select ok(
  not exists (
    select 1
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role)
    where has_function_privilege(api.role, 'private.purge_attempts()', 'EXECUTE')
  ),
  'no API role can run the attempts purge'
);

select ok(
  to_regclass('cron.job') is null
  or exists (
    select 1 from cron.job
    where jobname = 'cloxa-purge-attempts' and schedule = '0 * * * *'
      and command = 'select private.purge_attempts()'
  ),
  'when pg_cron is present, the attempts purge runs every hour'
);

-- Indexes -------------------------------------------------------------------------------------

select has_index(
  'public', 'clock_events', 'clock_events_org_occurred_at_idx',
  array['organization_id', 'occurred_at', 'id']::name[],
  'clock_events has an (organization_id, occurred_at, id) index'
);

select has_index(
  'public', 'clock_events', 'clock_events_org_correction_server_at_idx',
  array['organization_id', 'server_at', 'id']::name[],
  'clock_events has an (organization_id, server_at, id) index'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_index as i
    join pg_catalog.pg_class as c on c.oid = i.indexrelid
    where c.relname = 'clock_events_org_correction_server_at_idx'
      and pg_catalog.pg_get_expr(i.indpred, i.indrelid) like '%source = ''correction''%'
  ),
  'the server_at index only covers corrections'
);

-- Fixtures (rolled back) ----------------------------------------------------------------------

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-000000033f0a', 'Hygiene org');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-000000033fa1', '10000000-0000-4000-8000-000000033f0a', 'Site H1');

insert into public.kiosk_devices (id, organization_id, site_id, name, created_by) values
  ('60000000-0000-4000-8000-000000033f01', '10000000-0000-4000-8000-000000033f0a',
   '20000000-0000-4000-8000-000000033fa1', 'Tablet H1', '00000000-0000-4000-8000-000000033f01');

insert into private.auth_attempts (key_hash, kind, created_at) values
  (digest('hygiene-old', 'sha256'), 'otp_request', now() - interval '25 hours'),
  (digest('hygiene-fresh', 'sha256'), 'otp_request', now() - interval '1 hour');

insert into private.kiosk_attempts (kind, device_id, employee_id, created_at) values
  ('pin_failure', '60000000-0000-4000-8000-000000033f01', '40000000-0000-4000-8000-000000033f01',
   now() - interval '25 hours'),
  ('pin_failure', '60000000-0000-4000-8000-000000033f01', '40000000-0000-4000-8000-000000033f02',
   now() - interval '1 hour');

insert into private.kiosk_pairing_codes (code_hash, organization_id, device_id, created_at, expires_at) values
  (digest('hygiene-code-old', 'sha256'), '10000000-0000-4000-8000-000000033f0a',
   '60000000-0000-4000-8000-000000033f01', now() - interval '2 days', now() - interval '2 days' + interval '10 minutes'),
  (digest('hygiene-code-fresh', 'sha256'), '10000000-0000-4000-8000-000000033f0a',
   '60000000-0000-4000-8000-000000033f01', now(), now() + interval '10 minutes');

-- Purge ---------------------------------------------------------------------------------------

create temporary table purge_result on commit drop as select private.purge_attempts() as result;

select ok(
  not exists (select 1 from private.auth_attempts where key_hash = digest('hygiene-old', 'sha256')),
  'a 25-hour-old auth attempt is removed'
);

select ok(
  exists (select 1 from private.auth_attempts where key_hash = digest('hygiene-fresh', 'sha256')),
  'a fresh auth attempt stays'
);

select ok(
  not exists (
    select 1 from private.kiosk_attempts where employee_id = '40000000-0000-4000-8000-000000033f01'
  ),
  'a 25-hour-old kiosk attempt is removed'
);

select ok(
  exists (
    select 1 from private.kiosk_attempts where employee_id = '40000000-0000-4000-8000-000000033f02'
  ),
  'a fresh kiosk attempt stays'
);

select ok(
  not exists (select 1 from private.kiosk_pairing_codes where code_hash = digest('hygiene-code-old', 'sha256')),
  'a pairing code expired over a day ago is removed'
);

select ok(
  exists (select 1 from private.kiosk_pairing_codes where code_hash = digest('hygiene-code-fresh', 'sha256')),
  'a valid pairing code stays'
);

select ok(
  (select (result ->> 'auth_attempts_purged')::integer >= 1
      and (result ->> 'kiosk_attempts_purged')::integer >= 1
      and (result ->> 'pairing_codes_purged')::integer >= 1
   from purge_result),
  'the purge reports what it removed'
);

select * from finish();
rollback;
