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

select plan(11);

-- Fixtures (rolled back). u1 works in org A (e1) and org B (e3), u2 in org A (e2).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000000510' || n)::uuid, 'caps-u' || n || '@example.test'
from generate_series(1, 2) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000510a', 'Caps Org A'),
  ('10000000-0000-4000-8000-00000000510b', 'Caps Org B');

insert into public.memberships (organization_id, user_id, role, status) values
  ('10000000-0000-4000-8000-00000000510a', '00000000-0000-4000-8000-000000005101', 'employee', 'active'),
  ('10000000-0000-4000-8000-00000000510b', '00000000-0000-4000-8000-000000005101', 'employee', 'active'),
  ('10000000-0000-4000-8000-00000000510a', '00000000-0000-4000-8000-000000005102', 'employee', 'active');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000005101', '10000000-0000-4000-8000-00000000510a', '00000000-0000-4000-8000-000000005101', 'Caps one'),
  ('40000000-0000-4000-8000-000000005102', '10000000-0000-4000-8000-00000000510a', '00000000-0000-4000-8000-000000005102', 'Caps two'),
  ('40000000-0000-4000-8000-000000005103', '10000000-0000-4000-8000-00000000510b', '00000000-0000-4000-8000-000000005101', 'Caps one');

select ok(
  not exists (
    select 1
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role)
    where has_function_privilege(api.role, 'private.own_action_capped(uuid, uuid, text)', 'EXECUTE')
  ),
  'no API role can call the counter itself'
);

-- Own hours ---------------------------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000005101');
select lives_ok(
  $test$do $$ begin
    for n in 1..20 loop
      perform public.rpc_record_self_export('40000000-0000-4000-8000-000000005101', '2026-09-01', '2026-09-30');
    end loop;
  end; $$$test$,
  'twenty downloads of the own hours in an hour are fine'
);
select throws_ok(
  $$select public.rpc_record_self_export('40000000-0000-4000-8000-000000005101', '2026-09-01', '2026-09-30')$$,
  '54000', 'export_rate_limited', 'the next one is refused'
);
select lives_ok(
  $$select public.rpc_record_self_export('40000000-0000-4000-8000-000000005103', '2026-09-01', '2026-09-30')$$,
  'the hours at another employer have their own count'
);
select pg_temp.login('00000000-0000-4000-8000-000000005102');
select lives_ok(
  $$select public.rpc_record_self_export('40000000-0000-4000-8000-000000005102', '2026-09-01', '2026-09-30')$$,
  'and so has a colleague'
);

-- All own data ------------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000005101');
select lives_ok(
  $test$do $$ begin for n in 1..20 loop perform public.rpc_my_data_export(); end loop; end; $$$test$,
  'twenty downloads of all own data in an hour are fine, whatever else was downloaded'
);
select throws_ok($$select public.rpc_my_data_export()$$, '54000', 'export_rate_limited', 'the next one is refused');

-- Own PIN -----------------------------------------------------------------------------------------

select lives_ok(
  $test$do $$ begin for n in 1..20 loop perform public.rpc_set_my_pin('2580'); end loop; end; $$$test$,
  'twenty PIN changes in an hour are fine'
);
select throws_ok($$select public.rpc_set_my_pin('2580')$$, '54000', 'pin_rate_limited', 'the next one is refused');
reset role;

-- Refused calls leave nothing behind; an hour later it works again ------------------------------------

select results_eq(
  $$select action, organization_id, count(*) from public.audit_log
    where actor_user_id = '00000000-0000-4000-8000-000000005101'
    group by action, organization_id order by action, organization_id$$,
  $$values
    ('employee.kiosk_pin_set'::text, '10000000-0000-4000-8000-00000000510a'::uuid, 20::bigint),
    ('employee.kiosk_pin_set', '10000000-0000-4000-8000-00000000510b', 20),
    ('employee.self_data_exported', '10000000-0000-4000-8000-00000000510a', 20),
    ('employee.self_data_exported', '10000000-0000-4000-8000-00000000510b', 20),
    ('export.self_downloaded', '10000000-0000-4000-8000-00000000510a', 20),
    ('export.self_downloaded', '10000000-0000-4000-8000-00000000510b', 1)$$,
  'a refused call adds nothing to the activity log'
);

set local session_replication_role = replica;
update public.audit_log set created_at = created_at - interval '61 minutes'
where organization_id = '10000000-0000-4000-8000-00000000510a';
set local session_replication_role = origin;

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000005101');
select lives_ok(
  $$select public.rpc_record_self_export('40000000-0000-4000-8000-000000005101', '2026-09-01', '2026-09-30')$$,
  'an hour later it works again'
);
reset role;

select * from finish();
rollback;
