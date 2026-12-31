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

-- A minimal export snapshot as the web server would send it (as in exports.test.sql).
create function pg_temp.content(p_org text, p_created_by text, p_from text, p_to text, p_site_ids jsonb, p_rows jsonb)
returns text
language sql
as $$
  select jsonb_build_object(
    'format_version', 'cloxa.export.v1',
    'organization_id', p_org,
    'created_by', p_created_by,
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'timezone', 'Europe/Brussels'),
    'site_ids', p_site_ids,
    'rows', p_rows
  )::text;
$$;

create function pg_temp.row(p_employee text, p_day text, p_site text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'employee_id', p_employee,
    'day', p_day,
    'shifts', case when p_site is null then '[]'::jsonb
      else jsonb_build_array(jsonb_build_object('site_id', p_site)) end
  );
$$;

select plan(102);

-- Fixtures (rolled back). Org A (closed in this test): owner u1, admin u2, manager u3,
-- employee u4 (working: open shift), employee u5 (also employee in B), u10 (left earlier,
-- suspended), Eva (kiosk only), invitees u7 (linked) and one pending. Org B (stays open):
-- owner u6, u5, u8.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000036' || lpad(n::text, 2, '0'))::uuid, 'closeorg-u' || n || '@example.test'
from generate_series(1, 10) as n
where n <> 7;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000003607', 'closeorg-linked@example.test');

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000360a', 'Sluiten Org A'),
  ('10000000-0000-4000-8000-00000000360b', 'Sluiten Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000036a1', '10000000-0000-4000-8000-00000000360a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000036b1', '10000000-0000-4000-8000-00000000360b', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000003601', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003601', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000003602', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003602', 'admin', 'active'),
  ('30000000-0000-4000-8000-000000003603', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003603', 'manager', 'active'),
  ('30000000-0000-4000-8000-000000003604', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003604', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000003605', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003605', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000003610', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003610', 'employee', 'suspended'),
  ('30000000-0000-4000-8000-0000000036b6', '10000000-0000-4000-8000-00000000360b', '00000000-0000-4000-8000-000000003606', 'owner', 'active'),
  ('30000000-0000-4000-8000-0000000036b5', '10000000-0000-4000-8000-00000000360b', '00000000-0000-4000-8000-000000003605', 'employee', 'active'),
  ('30000000-0000-4000-8000-0000000036b8', '10000000-0000-4000-8000-00000000360b', '00000000-0000-4000-8000-000000003608', 'employee', 'active');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000003601', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003601', 'Olga Owner'),
  ('40000000-0000-4000-8000-000000003602', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003602', 'Ada Admin'),
  ('40000000-0000-4000-8000-000000003603', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003603', 'Mo Manager'),
  ('40000000-0000-4000-8000-000000003604', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003604', 'Walt Werkt'),
  ('40000000-0000-4000-8000-000000003605', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003605', 'Wanda in A'),
  ('40000000-0000-4000-8000-000000003610', '10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003610', 'Lena Weg'),
  ('40000000-0000-4000-8000-000000003691', '10000000-0000-4000-8000-00000000360a', null, 'Eva Een'),
  ('40000000-0000-4000-8000-0000000036b6', '10000000-0000-4000-8000-00000000360b', '00000000-0000-4000-8000-000000003606', 'Bea Owner B'),
  ('40000000-0000-4000-8000-0000000036b5', '10000000-0000-4000-8000-00000000360b', '00000000-0000-4000-8000-000000003605', 'Wanda in B'),
  ('40000000-0000-4000-8000-0000000036b8', '10000000-0000-4000-8000-00000000360b', '00000000-0000-4000-8000-000000003608', 'Bram in B');

update public.employees
set active = false, left_at = current_date - 10
where id = '40000000-0000-4000-8000-000000003610';

-- Oud Personeel left six years ago: retention would anonymise them, but not once A is closed.
insert into public.employees (id, organization_id, user_id, display_name, active, left_at)
values ('40000000-0000-4000-8000-000000003692', '10000000-0000-4000-8000-00000000360a', null, 'Oud Personeel', false,
  (current_date - interval '6 years')::date);

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000360a', '20000000-0000-4000-8000-0000000036a1', '40000000-0000-4000-8000-000000003604', null),
  ('10000000-0000-4000-8000-00000000360a', '20000000-0000-4000-8000-0000000036a1', '40000000-0000-4000-8000-000000003605', null),
  ('10000000-0000-4000-8000-00000000360a', '20000000-0000-4000-8000-0000000036a1', '40000000-0000-4000-8000-000000003691', null),
  ('10000000-0000-4000-8000-00000000360b', '20000000-0000-4000-8000-0000000036b1', '40000000-0000-4000-8000-0000000036b5', null),
  ('10000000-0000-4000-8000-00000000360b', '20000000-0000-4000-8000-0000000036b1', '40000000-0000-4000-8000-0000000036b8', null);
insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-00000000360a', '20000000-0000-4000-8000-0000000036a1', null, '30000000-0000-4000-8000-000000003603');

-- Walt is working: clocked in three hours ago.
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
values ('10000000-0000-4000-8000-00000000360a', '20000000-0000-4000-8000-0000000036a1', '40000000-0000-4000-8000-000000003604',
  'clock_in', now() - interval '3 hours', 'correction', '00000000-0000-4000-8000-000000003601', gen_random_uuid());

-- One session each for the owner, the manager, Walt and Wanda (who also works in B).
insert into auth.sessions (id, user_id) values
  ('50000000-0000-4000-8000-000000003601', '00000000-0000-4000-8000-000000003601'),
  ('50000000-0000-4000-8000-000000003603', '00000000-0000-4000-8000-000000003603'),
  ('50000000-0000-4000-8000-000000003604', '00000000-0000-4000-8000-000000003604'),
  ('50000000-0000-4000-8000-000000003605', '00000000-0000-4000-8000-000000003605');

create temporary table k (label text primary key, value text) on commit drop;
grant select, insert, update on k to anon, authenticated, service_role;
create temporary table inv (label text primary key, id uuid) on commit drop;
grant select, insert on inv to authenticated, service_role;
create temporary table res (
  closed_at timestamptz, grace_ends_at timestamptz, memberships_suspended integer, owners_admins_kept integer,
  devices_revoked integer, pairing_codes_deleted integer, invitations_closed integer, sessions_revoked integer,
  open_shifts integer
) on commit drop;
grant select, insert on res to service_role;

create function pg_temp.v(p_label text) returns text language sql as $$
  select value from k where label = p_label;
$$;

create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end;
$$;

-- Structure and grants -----------------------------------------------------------------------

select has_column('public', 'organizations', 'closed_at', 'organizations has closed_at');
select has_column('public', 'organizations', 'closed_by', 'organizations has closed_by');
select ok(
  has_function_privilege('service_role', 'public.rpc_admin_close_organization(uuid, text, text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.rpc_admin_close_organization(uuid, text, text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.rpc_admin_close_organization(uuid, text, text)', 'EXECUTE')
    and not has_function_privilege('public', 'public.rpc_admin_close_organization(uuid, text, text)', 'EXECUTE'),
  'closing is executable by service_role only'
);
select ok(
  has_function_privilege('service_role', 'public.rpc_admin_close_organization_info(uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.rpc_admin_close_organization_info(uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.rpc_admin_close_organization_info(uuid)', 'EXECUTE')
    and not has_function_privilege('public', 'public.rpc_admin_close_organization_info(uuid)', 'EXECUTE'),
  'the dry run is executable by service_role only'
);
select ok(
  has_function_privilege('authenticated', 'public.rpc_my_closed_organizations()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.rpc_my_closed_organizations()', 'EXECUTE')
    and not has_function_privilege('public', 'public.rpc_my_closed_organizations()', 'EXECUTE'),
  'only signed-in users can ask which of their organizations closed'
);
select ok(
  not exists (
    select 1 from pg_catalog.pg_proc as p
    where p.pronamespace = 'private'::regnamespace
      and p.proname in (
        'close_organization', 'close_organization_preview', 'my_closed_organizations', 'organization_closed',
        'closed_grace_ends_at', 'closed_organizations_past_grace', 'has_open_invitation',
        'refuse_write_when_org_closed', 'refuse_organization_change_when_closed'
      )
      and (pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
        or pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
        or pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE'))
  ),
  'no private function behind it is executable by an API role'
);

-- Two paired kiosks (A: one paired, one waiting; B: one paired) and Eva's PIN ---------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003601', '1 minute');
with created as (
  select * from public.rpc_kiosk_create('20000000-0000-4000-8000-0000000036a1', 'Ingang')
)
insert into k
select 'deviceA', device_id::text from created
union all
select 'codeA', pairing_code from created;
select lives_ok(
  $$select * from public.rpc_kiosk_create('20000000-0000-4000-8000-0000000036a1', 'Balie')$$,
  'a second kiosk of A waits for pairing'
);

select pg_temp.login('00000000-0000-4000-8000-000000003606', '1 minute');
with created as (
  select * from public.rpc_kiosk_create('20000000-0000-4000-8000-0000000036b1', 'Balie B')
)
insert into k
select 'deviceB', device_id::text from created
union all
select 'codeB', pairing_code from created;

select pg_temp.as_anon();
insert into k select 'secretA', device_secret from public.rpc_kiosk_pair(pg_temp.v('codeA'));
insert into k select 'secretB', device_secret from public.rpc_kiosk_pair(pg_temp.v('codeB'));
select ok(
  pg_temp.v('secretA') ~ '^[0-9a-f]{64}$' and pg_temp.v('secretB') ~ '^[0-9a-f]{64}$',
  'a kiosk of each organization is paired'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003602', '1 minute');
select lives_ok(
  $$select public.rpc_set_employee_pin('40000000-0000-4000-8000-000000003691', '2580')$$,
  'Eva gets a PIN'
);

-- Two invitations in A: one pending, one linked to a login (membership 'invited') ---------------------

select pg_temp.login('00000000-0000-4000-8000-000000003601', '1 minute');
insert into inv select 'pending', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000360a', 'closeorg-pending@example.test', 'employee', 'Nog Niet',
  array['20000000-0000-4000-8000-0000000036a1']::uuid[]);
insert into inv select 'linked', public.rpc_invite_member(
  '10000000-0000-4000-8000-00000000360a', 'closeorg-linked@example.test', 'employee', 'Bijna Binnen',
  array['20000000-0000-4000-8000-0000000036a1']::uuid[]);
reset role;
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select lives_ok(
  $$select public.rpc_link_invited_user((select id from inv where label = 'linked'), '00000000-0000-4000-8000-000000003607')$$,
  'one invitation is linked to its login'
);
reset role;
select is(
  (select count(*) from public.invitations where organization_id = '10000000-0000-4000-8000-00000000360a'
    and status in ('pending', 'linked')),
  2::bigint, 'two invitations are open before closing'
);

-- Nobody but the operator can close ----------------------------------------------------------------

select pg_temp.as_anon();
select throws_ok(
  $$select * from public.rpc_admin_close_organization('10000000-0000-4000-8000-00000000360a', 'Sluiten Org A', 'x')$$,
  '42501', null, 'anon cannot close an organization'
);
reset role;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003601', '1 minute');
select throws_ok(
  $$select * from public.rpc_admin_close_organization('10000000-0000-4000-8000-00000000360a', 'Sluiten Org A', 'x')$$,
  '42501', null, 'not even the owner of the organization can close it'
);
select pg_temp.login('00000000-0000-4000-8000-000000003606', '1 minute');
select throws_ok(
  $$select * from public.rpc_admin_close_organization('10000000-0000-4000-8000-00000000360a', 'Sluiten Org A', 'x')$$,
  '42501', null, 'the owner of another organization cannot close it'
);
select throws_ok(
  $$select * from public.rpc_admin_close_organization_info('10000000-0000-4000-8000-00000000360a')$$,
  '42501', null, 'nor read the dry run'
);
reset role;
set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
select throws_ok(
  $$select * from private.close_organization('10000000-0000-4000-8000-00000000360a', 'Sluiten Org A', 'x')$$,
  '42501', null, 'the private function is not callable even with the service key'
);

-- Dry run and refusals (service_role) -----------------------------------------------------------------

select results_eq(
  $$select memberships_to_suspend, owners_admins_kept, devices_to_revoke, invitations_open, open_shifts, logins_to_sign_out
    from public.rpc_admin_close_organization_info('10000000-0000-4000-8000-00000000360a')$$,
  $$values (3, 2, 2, 2, 1, 2)$$,
  'the dry run counts what closing would touch (the invited login is not signed out)'
);
select ok(
  (select pairing_codes from public.rpc_admin_close_organization_info('10000000-0000-4000-8000-00000000360a')) >= 1,
  'the dry run counts pairing codes'
);
select is(
  (select count(*) from public.rpc_admin_close_organization_info(gen_random_uuid())),
  0::bigint, 'the dry run of an unknown organization has no row'
);
select throws_ok(
  $$select * from public.rpc_admin_close_organization('10000000-0000-4000-8000-00000000360a', 'sluiten org a', 'op')$$,
  '22023', 'name_mismatch', 'the name must match exactly'
);
select throws_ok(
  $$select * from public.rpc_admin_close_organization('10000000-0000-4000-8000-00000000360a', 'Sluiten Org A', '  ')$$,
  '22023', 'invalid_input', 'the operator label may not be blank'
);
select throws_ok(
  $$select * from public.rpc_admin_close_organization(gen_random_uuid(), 'Sluiten Org A', 'op')$$,
  '22023', 'organization_not_found', 'an unknown organization is refused'
);
reset role;
select is(
  (select closed_at from public.organizations where id = '10000000-0000-4000-8000-00000000360a'),
  null::timestamptz, 'a refused close changes nothing'
);

-- Close org A ---------------------------------------------------------------------------------------------

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
insert into res select * from public.rpc_admin_close_organization(
  '10000000-0000-4000-8000-00000000360a', '  Sluiten Org A ', 'testoperator');
select results_eq(
  $$select memberships_suspended, owners_admins_kept, devices_revoked, invitations_closed, sessions_revoked, open_shifts from res$$,
  $$values (3, 2, 2, 2, 2, 1)$$,
  'closing reports what it did'
);
select throws_ok(
  $$select * from public.rpc_admin_close_organization('10000000-0000-4000-8000-00000000360a', 'Sluiten Org A', 'op')$$,
  '55000', 'already_closed', 'a closed organization cannot be closed again'
);
reset role;

-- What closing did ------------------------------------------------------------------------------------------

select results_eq(
  $$select closed_at is not null, closed_by from public.organizations where id = '10000000-0000-4000-8000-00000000360a'$$,
  $$values (true, 'testoperator'::text)$$,
  'the organization is marked closed, with the operator label'
);
select is(
  private.closed_grace_ends_at('2026-12-11 10:00:00+00'::timestamptz),
  '2027-01-10 10:00:00+00'::timestamptz,
  'the read + export period ends 30 days after closing'
);
select results_eq(
  $$select role from public.memberships where organization_id = '10000000-0000-4000-8000-00000000360a' and status = 'active' order by role$$,
  $$values ('admin'::text), ('owner'::text)$$,
  'only the owner and the admin are still active'
);
select is(
  (select count(*) from public.memberships where organization_id = '10000000-0000-4000-8000-00000000360a'
    and status <> 'suspended' and not (role in ('owner', 'admin') and status = 'active')),
  0::bigint, 'everyone else is suspended'
);
select is(
  (select count(*) from public.memberships where user_id = '00000000-0000-4000-8000-000000003607'),
  0::bigint, 'the unused invited membership is gone'
);
select is(
  (select count(*) from public.invitations where organization_id = '10000000-0000-4000-8000-00000000360a' and status = 'revoked'),
  2::bigint, 'both open invitations are closed'
);
select is(
  (select count(*) from public.memberships where organization_id = '10000000-0000-4000-8000-00000000360b' and status = 'active'),
  3::bigint, 'org B keeps all its active memberships'
);
select is(
  (select closed_at from public.organizations where id = '10000000-0000-4000-8000-00000000360b'),
  null::timestamptz, 'org B is not closed'
);
select is(
  (select count(*) from auth.sessions where user_id in ('00000000-0000-4000-8000-000000003603', '00000000-0000-4000-8000-000000003604')),
  0::bigint, 'logins with nowhere left to work are signed out'
);
select is(
  (select count(*) from auth.sessions where user_id in ('00000000-0000-4000-8000-000000003601', '00000000-0000-4000-8000-000000003605')),
  2::bigint, 'the owner and the employee who also works in B keep their session'
);
select is(
  (select count(*) from public.kiosk_devices where organization_id = '10000000-0000-4000-8000-00000000360a' and status <> 'revoked'),
  0::bigint, 'every kiosk of A is revoked'
);
select is(
  (select count(*) from private.kiosk_pairing_codes where organization_id = '10000000-0000-4000-8000-00000000360a'),
  0::bigint, 'no pairing code of A is left'
);
select is(
  (select status from public.kiosk_devices where id = pg_temp.v('deviceB')::uuid),
  'active', 'the kiosk of org B is untouched'
);
select is(
  (select count(*) from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000360a' and action = 'organization.closed'),
  1::bigint, 'one audit row for the closing'
);
select is(
  (select metadata ->> 'memberships_suspended' from public.audit_log
    where organization_id = '10000000-0000-4000-8000-00000000360a' and action = 'organization.closed'),
  '3', 'the audit row carries counts only'
);
select is(
  private.verify_audit_chain('10000000-0000-4000-8000-00000000360a'),
  null::uuid, 'the audit chain of A still verifies'
);

-- Kiosks stop -------------------------------------------------------------------------------------------------

select pg_temp.as_anon();
select throws_ok(
  $$select * from public.rpc_kiosk_roster(pg_temp.v('secretA'))$$,
  '42501', 'device_unknown', 'a kiosk of the closed organization shows no roster'
);
select results_eq(
  $$select ok, error_code from public.rpc_kiosk_status(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000003691', '2580')$$,
  $$values (false, 'device_unknown'::text)$$,
  'and checks no PIN'
);
select results_eq(
  $$select ok, error_code from public.rpc_kiosk_clock(pg_temp.v('secretA'), '40000000-0000-4000-8000-000000003691', '2580', 'clock_in', gen_random_uuid())$$,
  $$values (false, 'device_unknown'::text)$$,
  'and cannot clock'
);
select lives_ok(
  $$select * from public.rpc_kiosk_roster(pg_temp.v('secretB'))$$,
  'the kiosk of org B still works'
);
reset role;

-- Employees and managers ---------------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003604');
select throws_ok(
  $$select public.rpc_clock('clock_out', gen_random_uuid(), '20000000-0000-4000-8000-0000000036a1')$$,
  '42501', 'not_authorized', 'a suspended employee cannot clock out'
);
select is((select count(*) from public.employees), 0::bigint, 'an employee of the closed organization reads nothing');
select pg_temp.login('00000000-0000-4000-8000-000000003603', '1 minute');
select is((select count(*) from public.employees), 0::bigint, 'nor does a manager');
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000360a', 'Door manager')$$,
  '42501', 'not_authorized', 'a manager of the closed organization can do nothing'
);
select pg_temp.login('00000000-0000-4000-8000-000000003605');
select results_eq(
  $$select name from public.organizations$$,
  $$values ('Sluiten Org B'::text)$$,
  'someone who also works in B sees only B'
);

-- Owner and admin keep read + export ------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000003601', '1 minute');
select ok(
  (select closed_at is not null from public.organizations where id = '10000000-0000-4000-8000-00000000360a'),
  'the owner sees the organization, closed'
);
select ok((select count(*) from public.employees) >= 7, 'the owner still reads the people');
select is(
  (select count(*) from public.clock_events where organization_id = '10000000-0000-4000-8000-00000000360a'),
  1::bigint, 'and the clock events'
);
select pg_temp.login('00000000-0000-4000-8000-000000003602', '1 minute');
select ok((select count(*) from public.employees) >= 7, 'the admin reads the people too');

select pg_temp.login('00000000-0000-4000-8000-000000003601', '1 minute');
insert into inv select 'export', public.rpc_create_export(
  '10000000-0000-4000-8000-00000000360a', '2026-12-01', '2026-12-31', null, 1,
  pg_temp.content('10000000-0000-4000-8000-00000000360a', '00000000-0000-4000-8000-000000003601',
    '2026-12-01', '2026-12-31', 'null',
    jsonb_build_array(pg_temp.row('40000000-0000-4000-8000-000000003604', '2026-12-01', '20000000-0000-4000-8000-0000000036a1'))),
  decode(repeat('cd', 64), 'hex'), 'test-key');
select is(
  (select count(*) from public.exports where organization_id = '10000000-0000-4000-8000-00000000360a'),
  1::bigint, 'the owner can still create a signed export'
);
select lives_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-00000000360a', (select id from inv where label = 'export'), 'csv')$$,
  'and download it (audited)'
);
select lives_ok(
  $$select public.rpc_subject_export('40000000-0000-4000-8000-000000003691')$$,
  'and take an access export of a person'
);

-- Owner and admin cannot write ---------------------------------------------------------------------------------------

select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000360a', 'Nieuwe locatie')$$,
  '55000', 'organization_closed', 'no new site'
);
select throws_ok(
  $$select public.rpc_update_site('20000000-0000-4000-8000-0000000036a1', 'Andere naam', true)$$,
  '55000', 'organization_closed', 'no site change'
);
select throws_ok(
  $$select public.rpc_update_org_settings('10000000-0000-4000-8000-00000000360a', 5, false, 60, 30)$$,
  '55000', 'organization_closed', 'no settings change'
);
select throws_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000360a', 'closeorg-late@example.test', 'employee', 'Te Laat',
    array['20000000-0000-4000-8000-0000000036a1']::uuid[])$$,
  '55000', 'organization_closed', 'no new invitation'
);
select throws_ok(
  $$select public.rpc_create_staff('10000000-0000-4000-8000-00000000360a', 'Nieuw Personeel', null, array['20000000-0000-4000-8000-0000000036a1']::uuid[])$$,
  '55000', 'organization_closed', 'no new staff member'
);
select throws_ok(
  $$select public.rpc_kiosk_create('20000000-0000-4000-8000-0000000036a1', 'Nieuwe kiosk')$$,
  '55000', 'organization_closed', 'no new kiosk'
);
select throws_ok(
  $$select public.rpc_set_org_module('10000000-0000-4000-8000-00000000360a', 'student', true, '{}')$$,
  '55000', 'organization_closed', 'no module change'
);
select throws_ok(
  $$select public.rpc_set_employee_pin('40000000-0000-4000-8000-000000003691', '3690')$$,
  '55000', 'organization_closed', 'no new PIN'
);
select throws_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000003691')$$,
  '55000', 'organization_closed', 'no offboarding'
);
select pg_temp.login('00000000-0000-4000-8000-000000003602', '1 minute');
select throws_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000360a', 'Door admin')$$,
  '55000', 'organization_closed', 'the admin cannot write either'
);
reset role;

-- Every table refuses writes of a closed organization (the guard works below the RPCs) ----------------------------------

select throws_ok($$insert into public.sites (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'sites refuse inserts');
select throws_ok($$insert into public.memberships (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'memberships refuse inserts');
select throws_ok($$insert into public.employees (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'employees refuse inserts');
select throws_ok($$insert into public.site_assignments (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'site assignments refuse inserts');
select throws_ok($$insert into public.clock_events (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'clock events refuse inserts');
select throws_ok($$insert into public.schedules (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'schedules refuse inserts');
select throws_ok($$insert into public.correction_requests (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'correction requests refuse inserts');
select throws_ok($$insert into public.invitations (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'invitations refuse inserts');
select throws_ok($$insert into public.kiosk_devices (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'kiosk devices refuse inserts');
select throws_ok($$insert into private.kiosk_pairing_codes (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'pairing codes refuse inserts');
select throws_ok($$insert into public.employee_pins (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'PINs refuse inserts');
select throws_ok($$insert into public.org_modules (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'modules refuse inserts');
select throws_ok($$insert into public.employee_module_data (organization_id) values ('10000000-0000-4000-8000-00000000360a')$$,
  '55000', 'organization_closed', 'module data refuses inserts');
select throws_ok($$update public.employees set display_name = 'Anders' where organization_id = '10000000-0000-4000-8000-00000000360a'$$,
  '55000', 'organization_closed', 'employees refuse updates');
select throws_ok($$delete from public.memberships where organization_id = '10000000-0000-4000-8000-00000000360a' and role = 'owner'$$,
  '55000', 'organization_closed', 'memberships refuse deletes');
select throws_ok($$update public.organizations set name = 'Anders' where id = '10000000-0000-4000-8000-00000000360a'$$,
  '55000', 'organization_closed', 'the organization row is read-only');
select throws_ok($$update public.organizations set closed_at = null, closed_by = null where id = '10000000-0000-4000-8000-00000000360a'$$,
  '55000', 'organization_closed', 'and cannot be reopened by a plain update');

-- Org B is not affected ---------------------------------------------------------------------------------------------------

select lives_ok(
  $$insert into public.sites (organization_id, name) values ('10000000-0000-4000-8000-00000000360b', 'Tweede locatie B')$$,
  'org B still accepts writes'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003606', '1 minute');
select lives_ok(
  $$select public.rpc_create_site('10000000-0000-4000-8000-00000000360b', 'Derde locatie B')$$,
  'and its owner still changes things'
);
reset role;

-- The calm message for people the closing suspended -------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003604');
select results_eq(
  $$select organization_name from public.rpc_my_closed_organizations()$$,
  $$values ('Sluiten Org A'::text)$$,
  'a suspended employee is told which organization closed'
);
select pg_temp.login('00000000-0000-4000-8000-000000003605');
select results_eq(
  $$select organization_name from public.rpc_my_closed_organizations()$$,
  $$values ('Sluiten Org A'::text)$$,
  'someone who also works in B is told about A only'
);
select pg_temp.login('00000000-0000-4000-8000-000000003610');
select is((select count(*) from public.rpc_my_closed_organizations()), 1::bigint, 'someone who had left before also sees it');
select pg_temp.login('00000000-0000-4000-8000-000000003606', '1 minute');
select is((select count(*) from public.rpc_my_closed_organizations()), 0::bigint, 'the owner of B is told nothing');
select pg_temp.login('00000000-0000-4000-8000-000000003608');
select is((select count(*) from public.rpc_my_closed_organizations()), 0::bigint, 'nor is an employee of B');
select pg_temp.login('00000000-0000-4000-8000-000000003601', '1 minute');
select is((select count(*) from public.rpc_my_closed_organizations()), 0::bigint, 'the owner of A is still active: the banner tells them, not this');
reset role;

-- Employees keep their own records -------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000003604');
select ok(public.rpc_has_leaver_records(), 'an employee of the closed organization can still download their data');
select lives_ok(
  $$select public.rpc_my_data_export()$$,
  'and take their self-export'
);
select pg_temp.login('00000000-0000-4000-8000-000000003608');
select ok(not public.rpc_has_leaver_records(), 'someone of the open organization B has nothing to download as a leaver');
reset role;
select is(
  (select count(*) from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000360a'
    and action = 'employee.self_data_exported' and entity_id = '40000000-0000-4000-8000-000000003604'),
  1::bigint, 'the self-export is audited even though A is closed'
);

-- Retention leaves closed organizations to P37 and the guard ---------------------------------------------------------

select lives_ok($$select private.run_retention()$$, 'the nightly retention run does not fail');
select is(
  (select anonymised_at from public.employees where id = '40000000-0000-4000-8000-000000003692'),
  null::timestamptz, 'it does not touch a closed organization'
);
select is(
  (select count(*) from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000360a'
    and action = 'organization.retention_failed'),
  0::bigint, 'and logs no failure for it'
);
select throws_ok(
  $$update public.sites set organization_id = '10000000-0000-4000-8000-00000000360b' where id = '20000000-0000-4000-8000-0000000036a1'$$,
  '55000', 'organization_closed', 'a row cannot be moved out of a closed organization either'
);

-- The hook for the anonymise job (P37) --------------------------------------------------------------------------------------------

select is(
  (select count(*) from private.closed_organizations_past_grace(now())),
  0::bigint, 'nothing is past its grace period right after closing'
);
select results_eq(
  $$select organization_id from private.closed_organizations_past_grace(now() + interval '31 days')$$,
  $$values ('10000000-0000-4000-8000-00000000360a'::uuid)$$,
  'a month later organization A is due'
);

select * from finish();
rollback;
