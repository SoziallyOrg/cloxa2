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

select plan(8);

-- Fixtures (rolled back). Org A: owner u1, admin u2, site A1, kiosk-only people e1, e2, e3.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000049' || lpad((n + 10)::text, 2, '0'))::uuid, 'invite-admin-u' || n || '@example.test'
from generate_series(1, 2) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000491a', 'Invite Admin Org A');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000049a1', '10000000-0000-4000-8000-00000000491a', 'Site A1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000004911', '10000000-0000-4000-8000-00000000491a', '00000000-0000-4000-8000-000000004911', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000004912', '10000000-0000-4000-8000-00000000491a', '00000000-0000-4000-8000-000000004912', 'admin', 'active');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-0000000049e1', '10000000-0000-4000-8000-00000000491a', null, 'Kiosk Een'),
  ('40000000-0000-4000-8000-0000000049e2', '10000000-0000-4000-8000-00000000491a', null, 'Kiosk Twee'),
  ('40000000-0000-4000-8000-0000000049e3', '10000000-0000-4000-8000-00000000491a', null, 'Kiosk Drie');

insert into public.site_assignments (organization_id, site_id, employee_id)
select '10000000-0000-4000-8000-00000000491a', '20000000-0000-4000-8000-0000000049a1', id
from public.employees where organization_id = '10000000-0000-4000-8000-00000000491a';

-- An admin never creates admins ------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004912', '1 minute');

select throws_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000491a', 'admin1@example.test', 'admin', 'Nieuwe Admin',
    array['20000000-0000-4000-8000-0000000049a1']::uuid[])$$,
  '42501', 'role_not_allowed', 'an admin cannot invite an admin'
);
select throws_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-0000000049e1', 'admin2@example.test', 'admin')$$,
  '42501', 'role_not_allowed', 'an admin cannot invite an existing employee as admin'
);
select lives_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000491a', 'manager1@example.test', 'manager', 'Nieuwe Manager',
    array['20000000-0000-4000-8000-0000000049a1']::uuid[])$$,
  'an admin still invites a manager'
);
select lives_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-0000000049e2', 'manager2@example.test', 'manager')$$,
  'an admin still invites an existing employee as manager'
);

reset role;
select is(
  (select count(*) from public.invitations where email in ('admin1@example.test', 'admin2@example.test')),
  0::bigint, 'the refused invitations left nothing behind'
);

-- The owner may -----------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000004911', '1 minute');

select lives_ok(
  $$select public.rpc_invite_member('10000000-0000-4000-8000-00000000491a', 'admin3@example.test', 'admin', 'Nieuwe Admin',
    array['20000000-0000-4000-8000-0000000049a1']::uuid[])$$,
  'an owner invites an admin'
);
select lives_ok(
  $$select public.rpc_invite_existing_employee('40000000-0000-4000-8000-0000000049e3', 'admin4@example.test', 'admin')$$,
  'an owner invites an existing employee as admin'
);
reset role;
select is(
  (select count(*) from public.invitations where role = 'admin' and organization_id = '10000000-0000-4000-8000-00000000491a'),
  2::bigint, 'two admin invitations exist, both from the owner'
);

select * from finish();
rollback;
