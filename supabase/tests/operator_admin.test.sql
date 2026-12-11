begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

select plan(33);

create function pg_temp.h(p_label text)
returns bytea
language sql
immutable
as $$
  select extensions.digest(p_label, 'sha256');
$$;
grant execute on function pg_temp.h(text) to service_role, anon, authenticated;

-- Grants and signatures ----------------------------------------------------------------------

select is(
  array(
    select p.oid::regprocedure::text from pg_catalog.pg_proc as p
    where p.proname in ('rpc_submit_pilot_request', 'rpc_admin_activate_pilot_request', 'rpc_admin_forget_pilot_request')
      and p.pronamespace = 'public'::regnamespace
      and (
        pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
        or pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
        or pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE')
        or not pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
      )
  ),
  '{}'::text[],
  'submit, activate and forget are executable by service_role only'
);
select is(
  (select count(*) from pg_catalog.pg_proc as p
    where p.proname in ('rpc_submit_pilot_request', 'rpc_admin_activate_pilot_request', 'rpc_admin_forget_pilot_request')
      and p.pronamespace = 'public'::regnamespace),
  3::bigint, 'each of them has exactly one signature'
);
select ok(
  not exists (
    select 1 from pg_catalog.pg_proc as p
    where p.pronamespace = 'private'::regnamespace
      and p.proname in ('forget_pilot_request', 'activate_pilot_request', 'submit_pilot_request')
      and (pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
        or pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
        or pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE'))
  ),
  'the private functions behind them are not executable by API roles'
);
select hasnt_function(
  'public', 'rpc_admin_activate_pilot_request', array['uuid', 'uuid', 'text'],
  'the old three-argument activate wrapper is gone'
);
select hasnt_function(
  'private', 'activate_pilot_request', array['uuid', 'uuid', 'text'],
  'and so is the old private function'
);
select has_function(
  'public', 'rpc_admin_activate_pilot_request', array['uuid', 'uuid', 'text', 'text'],
  'activate takes the corrected organization name as a fourth argument'
);

-- Fixtures -------------------------------------------------------------------------------------

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000b01', 'op-tenant-owner@example.test'),
  ('00000000-0000-4000-8000-000000000b02', 'op-owner-1@example.test'),
  ('00000000-0000-4000-8000-000000000b03', 'op-owner-2@example.test'),
  ('00000000-0000-4000-8000-000000000b04', 'op-owner-3@example.test'),
  ('00000000-0000-4000-8000-000000000b05', 'op-owner-4@example.test');
insert into public.organizations (id, name) values ('10000000-0000-4000-8000-000000000b0a', 'Operator tenant');
insert into public.memberships (organization_id, user_id, role, status)
values ('10000000-0000-4000-8000-000000000b0a', '00000000-0000-4000-8000-000000000b01', 'owner', 'active');

insert into private.pilot_requests (id, status, handled_at, organization_id, company_name, vat_number, contact_name, email, employee_range, sector)
values
  ('30000000-0000-4000-8000-000000000b11', 'open', null, null, 'Origineel BV', 'BE0403019261', 'Contact Een', 'op-a1@example.test', '1-9', 'horeca'),
  ('30000000-0000-4000-8000-000000000b12', 'open', null, null, 'Origineel BV', 'BE0403019261', 'Contact Twee', 'op-a2@example.test', '1-9', 'horeca'),
  ('30000000-0000-4000-8000-000000000b13', 'open', null, null, 'Origineel BV', 'BE0403019261', 'Contact Drie', 'op-a3@example.test', '1-9', 'horeca'),
  ('30000000-0000-4000-8000-000000000b14', 'open', null, null, 'Origineel BV', 'BE0403019261', 'Contact Vier', 'op-a4@example.test', '1-9', 'horeca'),
  ('30000000-0000-4000-8000-000000000b21', 'open', null, null, 'Vergeet open', 'BE0403019261', 'Contact F1', 'op-f1@example.test', '1-9', 'andere'),
  ('30000000-0000-4000-8000-000000000b22', 'rejected', now(), null, 'Vergeet afgewezen', 'BE0403019261', 'Contact F2', 'op-f2@example.test', '1-9', 'andere'),
  ('30000000-0000-4000-8000-000000000b23', 'activated', now(), '10000000-0000-4000-8000-000000000b0a', 'Vergeet geactiveerd', 'BE0403019261', 'Contact F3', 'op-f3@example.test', '1-9', 'andere');

-- No access without the service key ----------------------------------------------------------------

set local role anon;
set local "request.jwt.claims" = '{"role":"anon"}';
select throws_ok(
  $$select public.rpc_admin_forget_pilot_request('30000000-0000-4000-8000-000000000b21')$$,
  '42501', null, 'anon cannot forget a request'
);
reset role;

set local role authenticated;
set local "request.jwt.claims" = '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000b01"}';
select throws_ok(
  $$select public.rpc_admin_forget_pilot_request('30000000-0000-4000-8000-000000000b21')$$,
  '42501', null, 'the owner of another organization cannot forget a request'
);
select throws_ok(
  $$select * from public.rpc_admin_activate_pilot_request('30000000-0000-4000-8000-000000000b11', '00000000-0000-4000-8000-000000000b02', null, 'Rogue')$$,
  '42501', null, 'nor activate one'
);
reset role;

-- Submit returns the id ------------------------------------------------------------------------------

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';

select public.rpc_submit_pilot_request(
  'Nieuw BV', 'BE0403019261', 'Jo Nieuw', 'op-new@example.test', null, '10-49', 'bouw', null, true,
  pg_temp.h('e:op-new'), pg_temp.h('ip:op-new')
) as new_id \gset
reset role;
select is(
  (select email from private.pilot_requests where id = :'new_id'),
  'op-new@example.test', 'submit returns the id of the stored request'
);
set local role service_role;
select is(
  (select count(*) from generate_series(1, 5) as n
    where public.rpc_submit_pilot_request(
      'Limiet BV', 'BE0403019261', 'Jo Limiet', 'op-limit@example.test', null, '1-9', 'horeca', null, true,
      pg_temp.h('e:op-limit'), null
    ) is not null),
  3::bigint, 'a rate-limited submit returns null instead of an id'
);

-- Activate with a corrected name ------------------------------------------------------------------------

select is(
  (select count(*) from public.rpc_admin_activate_pilot_request(
    '30000000-0000-4000-8000-000000000b11', '00000000-0000-4000-8000-000000000b02', null, '  Gecorrigeerde Bakkerij ')),
  1::bigint, 'activating with a corrected name creates the organization'
);
reset role;
select results_eq(
  $$select o.name, s.name, r.status
    from private.pilot_requests as r
    join public.organizations as o on o.id = r.organization_id
    join public.sites as s on s.organization_id = o.id
    where r.id = '30000000-0000-4000-8000-000000000b11'$$,
  $$values ('Gecorrigeerde Bakkerij'::text, 'Gecorrigeerde Bakkerij'::text, 'activated'::text)$$,
  'the organization and its first site take the corrected, trimmed name'
);
select is(
  (select count(*) from public.audit_log where action = 'organization.created'
    and organization_id = (select organization_id from private.pilot_requests where id = '30000000-0000-4000-8000-000000000b11')),
  1::bigint, 'the activation is still audited'
);

set local role service_role;
select is(
  (select count(*) from public.rpc_admin_activate_pilot_request(
    '30000000-0000-4000-8000-000000000b12', '00000000-0000-4000-8000-000000000b03', 'Winkel Centrum', 'Naam Twee')),
  1::bigint, 'activating with both a site name and a corrected name works'
);
reset role;
select results_eq(
  $$select o.name, s.name
    from private.pilot_requests as r
    join public.organizations as o on o.id = r.organization_id
    join public.sites as s on s.organization_id = o.id
    where r.id = '30000000-0000-4000-8000-000000000b12'$$,
  $$values ('Naam Twee'::text, 'Winkel Centrum'::text)$$,
  'an explicit site name wins for the first site'
);

set local role service_role;
select is(
  (select count(*) from public.rpc_admin_activate_pilot_request(
    '30000000-0000-4000-8000-000000000b13', '00000000-0000-4000-8000-000000000b04')),
  1::bigint, 'activating without any name still works'
);
reset role;
select results_eq(
  $$select o.name, s.name
    from private.pilot_requests as r
    join public.organizations as o on o.id = r.organization_id
    join public.sites as s on s.organization_id = o.id
    where r.id = '30000000-0000-4000-8000-000000000b13'$$,
  $$values ('Origineel BV'::text, 'Origineel BV'::text)$$,
  'without a corrected name the requested company name is used'
);

set local role service_role;
select throws_ok(
  $$select * from public.rpc_admin_activate_pilot_request('30000000-0000-4000-8000-000000000b14', '00000000-0000-4000-8000-000000000b05', null, '   ')$$,
  '22023', 'invalid_input', 'a blank corrected name is refused'
);
select throws_ok(
  $$select * from public.rpc_admin_activate_pilot_request('30000000-0000-4000-8000-000000000b14', '00000000-0000-4000-8000-000000000b05', null, '')$$,
  '22023', 'invalid_input', 'an empty corrected name is refused'
);
select throws_ok(
  $$select * from public.rpc_admin_activate_pilot_request('30000000-0000-4000-8000-000000000b14', '00000000-0000-4000-8000-000000000b05', null, repeat('x', 201))$$,
  '22023', 'invalid_input', 'a corrected name over 200 characters is refused'
);
reset role;
select is(
  (select status from private.pilot_requests where id = '30000000-0000-4000-8000-000000000b14'),
  'open', 'a refused activation leaves the request open'
);

-- Forget -------------------------------------------------------------------------------------------------

select count(*) as requests_before from private.pilot_requests \gset
select count(*) as audit_before from public.audit_log \gset

set local role service_role;
select is(
  public.rpc_admin_forget_pilot_request('30000000-0000-4000-8000-000000000b21'),
  true, 'an open request can be forgotten'
);
reset role;
select is(
  (select count(*) from private.pilot_requests where id = '30000000-0000-4000-8000-000000000b21'),
  0::bigint, 'and is gone'
);
select is(
  (select count(*) from private.pilot_requests),
  :requests_before::bigint - 1, 'exactly one row was deleted'
);
select ok(
  exists (select 1 from private.pilot_requests where id = '30000000-0000-4000-8000-000000000b22'),
  'other requests are untouched'
);

set local role service_role;
select is(
  public.rpc_admin_forget_pilot_request('30000000-0000-4000-8000-000000000b21'),
  false, 'forgetting it again changes nothing'
);
select is(
  public.rpc_admin_forget_pilot_request('30000000-0000-4000-8000-0000000000ff'),
  false, 'an unknown id changes nothing'
);
select is(
  public.rpc_admin_forget_pilot_request('30000000-0000-4000-8000-000000000b22'),
  true, 'a rejected request can be forgotten'
);
select is(
  public.rpc_admin_forget_pilot_request('30000000-0000-4000-8000-000000000b23'),
  true, 'and so can an activated one'
);
reset role;
select is(
  (select count(*) from public.organizations where id = '10000000-0000-4000-8000-000000000b0a'),
  1::bigint, 'the organization of an activated request stays'
);
select is(
  (select count(*) from public.audit_log),
  :audit_before::bigint, 'forgetting writes no audit_log row (there is no organization to put it under)'
);
select is(
  (select count(*) from private.pilot_requests where id in (
    '30000000-0000-4000-8000-000000000b21', '30000000-0000-4000-8000-000000000b22', '30000000-0000-4000-8000-000000000b23')),
  0::bigint, 'all three forgotten requests are gone'
);

select * from finish();
rollback;
