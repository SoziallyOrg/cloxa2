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

select plan(39);

-- Fixtures (rolled back). Org A (sites A1): owner u1, manager u2 (manages A1), Wanda u3
-- (also an employee in B), Walt u4 (works), Pia u5 (on break), Lena u7 (left a while
-- ago), u8 (left 6 years ago: gets anonymised), u9 (suspended, never offboarded), Ines
-- u10 (also an employee in B). Org B: owner u6, Wanda, Ines. Org C: owner u11.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000021' || lpad(n::text, 2, '0'))::uuid, 'leaver-u' || n || '@example.test'
from generate_series(1, 12) as n;

insert into public.organizations (id, name, timezone) values
  ('10000000-0000-4000-8000-00000000210a', 'Leavers Org A', 'Europe/Brussels'),
  ('10000000-0000-4000-8000-00000000210b', 'Leavers Org B', 'Europe/Brussels'),
  ('10000000-0000-4000-8000-00000000210c', 'Leavers Org C', 'Europe/Brussels');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000021a1', '10000000-0000-4000-8000-00000000210a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000021b1', '10000000-0000-4000-8000-00000000210b', 'Site B1'),
  ('20000000-0000-4000-8000-0000000021c1', '10000000-0000-4000-8000-00000000210c', 'Site C1');

insert into public.memberships (id, organization_id, user_id, role, status) values
  ('30000000-0000-4000-8000-000000002101', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002101', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000002102', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002102', 'manager', 'active'),
  ('30000000-0000-4000-8000-000000002103', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002103', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000002104', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002104', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000002105', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002105', 'employee', 'active'),
  ('30000000-0000-4000-8000-000000002107', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002107', 'employee', 'suspended'),
  ('30000000-0000-4000-8000-000000002108', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002108', 'employee', 'suspended'),
  ('30000000-0000-4000-8000-000000002109', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002109', 'employee', 'suspended'),
  ('30000000-0000-4000-8000-000000002110', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002110', 'employee', 'active'),
  ('30000000-0000-4000-8000-0000000021b6', '10000000-0000-4000-8000-00000000210b', '00000000-0000-4000-8000-000000002106', 'owner', 'active'),
  ('30000000-0000-4000-8000-0000000021b3', '10000000-0000-4000-8000-00000000210b', '00000000-0000-4000-8000-000000002103', 'employee', 'active'),
  ('30000000-0000-4000-8000-0000000021b0', '10000000-0000-4000-8000-00000000210b', '00000000-0000-4000-8000-000000002110', 'employee', 'active'),
  ('30000000-0000-4000-8000-0000000021c1', '10000000-0000-4000-8000-00000000210c', '00000000-0000-4000-8000-000000002111', 'owner', 'active'),
  ('30000000-0000-4000-8000-000000002112', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002112', 'employee', 'active');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-000000002101', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002101', 'Owner A'),
  ('40000000-0000-4000-8000-000000002102', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002102', 'Manager A'),
  ('40000000-0000-4000-8000-000000002103', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002103', 'Wanda in A'),
  ('40000000-0000-4000-8000-000000002104', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002104', 'Walt'),
  ('40000000-0000-4000-8000-000000002105', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002105', 'Pia'),
  ('40000000-0000-4000-8000-000000002107', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002107', 'Lena'),
  ('40000000-0000-4000-8000-000000002108', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002108', 'Oud Personeel'),
  ('40000000-0000-4000-8000-000000002109', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002109', 'Geschorst'),
  ('40000000-0000-4000-8000-000000002110', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002110', 'Ines in A'),
  ('40000000-0000-4000-8000-000000002106', '10000000-0000-4000-8000-00000000210b', '00000000-0000-4000-8000-000000002106', 'Owner B'),
  ('40000000-0000-4000-8000-0000000021b3', '10000000-0000-4000-8000-00000000210b', '00000000-0000-4000-8000-000000002103', 'Wanda in B'),
  ('40000000-0000-4000-8000-0000000021b0', '10000000-0000-4000-8000-00000000210b', '00000000-0000-4000-8000-000000002110', 'Ines in B'),
  ('40000000-0000-4000-8000-000000002111', '10000000-0000-4000-8000-00000000210c', '00000000-0000-4000-8000-000000002111', 'Owner C'),
  ('40000000-0000-4000-8000-000000002112', '10000000-0000-4000-8000-00000000210a', '00000000-0000-4000-8000-000000002112', 'Vera');

-- Lena left ten days ago; u8 left six years ago (anonymised below).
update public.employees
set active = false, left_at = current_date - 10
where id = '40000000-0000-4000-8000-000000002107';
update public.employees
set active = false, left_at = (current_date - interval '6 years')::date
where id = '40000000-0000-4000-8000-000000002108';

-- The manager manages A1; the people who work there are Walt and Pia.
insert into public.site_assignments (organization_id, site_id, membership_id) values
  ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1', '30000000-0000-4000-8000-000000002102');
insert into public.site_assignments (organization_id, site_id, employee_id) values
  ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1', '40000000-0000-4000-8000-000000002104'),
  ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1', '40000000-0000-4000-8000-000000002105'),
  ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1', '40000000-0000-4000-8000-000000002112');

-- Walt is working (clocked in 5 hours ago); Pia is on a break (in 6 hours ago, break 1 hour ago).
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
values
  ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1', '40000000-0000-4000-8000-000000002104',
   'clock_in', now() - interval '5 hours', 'correction', '00000000-0000-4000-8000-000000002101', gen_random_uuid()),
  ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1', '40000000-0000-4000-8000-000000002105',
   'clock_in', now() - interval '6 hours', 'correction', '00000000-0000-4000-8000-000000002101', gen_random_uuid()),
  ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1', '40000000-0000-4000-8000-000000002105',
   'break_start', now() - interval '1 hour', 'correction', '00000000-0000-4000-8000-000000002101', gen_random_uuid());

-- Vera clocked in 8 hours ago and out 7 hours ago, but the clock-out was voided: the shift is
-- open again.
insert into public.clock_events (id, organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
values
  ('60000000-0000-4000-8000-000000002121', '10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1',
   '40000000-0000-4000-8000-000000002112', 'clock_in', now() - interval '8 hours', 'correction',
   '00000000-0000-4000-8000-000000002101', gen_random_uuid()),
  ('60000000-0000-4000-8000-000000002122', '10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1',
   '40000000-0000-4000-8000-000000002112', 'clock_out', now() - interval '7 hours', 'correction',
   '00000000-0000-4000-8000-000000002101', gen_random_uuid());
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id,
  idempotency_key, supersedes_event_id)
values ('10000000-0000-4000-8000-00000000210a', '20000000-0000-4000-8000-0000000021a1',
  '40000000-0000-4000-8000-000000002112', 'void', now() - interval '7 hours', 'correction',
  '00000000-0000-4000-8000-000000002101', gen_random_uuid(), '60000000-0000-4000-8000-000000002122');

-- Sessions: Walt has one, Wanda and Ines two each (shared by all their employers).
insert into auth.sessions (id, user_id) values
  ('50000000-0000-4000-8000-000000002141', '00000000-0000-4000-8000-000000002104'),
  ('50000000-0000-4000-8000-000000002131', '00000000-0000-4000-8000-000000002103'),
  ('50000000-0000-4000-8000-000000002132', '00000000-0000-4000-8000-000000002103'),
  ('50000000-0000-4000-8000-000000002101', '00000000-0000-4000-8000-000000002110'),
  ('50000000-0000-4000-8000-000000002102', '00000000-0000-4000-8000-000000002110');
insert into auth.refresh_tokens (token, user_id, session_id, revoked) values
  ('p21-walt-1', '00000000-0000-4000-8000-000000002104', '50000000-0000-4000-8000-000000002141', false),
  ('p21-wanda-1', '00000000-0000-4000-8000-000000002103', '50000000-0000-4000-8000-000000002131', false),
  ('p21-wanda-2', '00000000-0000-4000-8000-000000002103', '50000000-0000-4000-8000-000000002132', false);

create temporary table doc (value jsonb) on commit drop;
grant select, insert, delete on doc to authenticated;

-- Structure ---------------------------------------------------------------------------------

select ok(
  not has_function_privilege('authenticated', 'private.revoke_all_sessions(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.revoke_all_sessions(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.revoke_all_sessions(uuid)', 'EXECUTE'),
  'revoke_all_sessions is granted to no API role'
);

-- 1. No open shift at offboarding ------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002102', '1 minute');
select throws_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000002104')$$,
  '55000', 'open_shift', 'someone who is working cannot be offboarded'
);
select throws_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000002105')$$,
  '55000', 'open_shift', 'someone on a break cannot be offboarded either'
);
select throws_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000002112')$$,
  '55000', 'open_shift', 'voiding the clock-out reopens the shift: refused again'
);
reset role;
select results_eq(
  $$select e.active, e.left_at is null, m.status,
      (select count(*)::integer from auth.sessions where user_id = e.user_id)
    from public.employees as e
    join public.memberships as m on m.organization_id = e.organization_id and m.user_id = e.user_id
    where e.id = '40000000-0000-4000-8000-000000002104'$$,
  $$values (true, true, 'active'::text, 1)$$,
  'the refusal changed nothing: still active, no last day, session kept'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002102', '1 minute');
select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000002104', 'add', '{}',
      jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
        'type', 'clock_out', 'occurred_at', now() - interval '4 hours',
        'site_id', '20000000-0000-4000-8000-0000000021a1'))),
      'Vergeten uit te klokken')$$,
  'the manager closes the forgotten shift'
);
select lives_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000002104')$$,
  'after the correction Walt can be offboarded'
);
select lives_ok(
  $$select public.rpc_manager_correct('40000000-0000-4000-8000-000000002105', 'add', '{}',
      jsonb_build_object('events', jsonb_build_array(
        jsonb_build_object('type', 'break_end', 'occurred_at', now() - interval '50 minutes',
          'site_id', '20000000-0000-4000-8000-0000000021a1'),
        jsonb_build_object('type', 'clock_out', 'occurred_at', now() - interval '40 minutes',
          'site_id', '20000000-0000-4000-8000-0000000021a1'))),
      'Pauze en einde vergeten')$$,
  'the manager closes the break and the shift'
);
select lives_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000002105')$$,
  'after the correction Pia can be offboarded'
);
reset role;

-- 2. Only a login with nowhere else to work is signed out ------------------------------------

select results_eq(
  $$select e.active, e.left_at, m.status,
      (select count(*)::integer from auth.sessions where user_id = e.user_id),
      (select count(*)::integer from auth.refresh_tokens where user_id = e.user_id::text)
    from public.employees as e
    join public.memberships as m on m.organization_id = e.organization_id and m.user_id = e.user_id
    where e.id = '40000000-0000-4000-8000-000000002104'$$,
  $$values (false, (now() at time zone 'Europe/Brussels')::date, 'suspended'::text, 0, 0)$$,
  'a single-employer leaver is offboarded and signed out (sessions and refresh tokens)'
);
select is(
  (select (metadata ->> 'sessions_revoked')::integer from public.audit_log
   where action = 'employee.offboarded' and entity_id = '40000000-0000-4000-8000-000000002104'),
  1,
  'the offboarding audit row counts the sessions it ended'
);
select is(
  (select count(*) from public.audit_log
   where action = 'member.signed_out_everywhere' and entity_id = '40000000-0000-4000-8000-000000002104'),
  0::bigint,
  'offboarding no longer writes a separate sign-out row'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002101', '1 minute');
select lives_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000002103')$$,
  'the owner of A offboards Wanda, who also works in B'
);
reset role;
select results_eq(
  $$select m.status, e.active
    from public.memberships as m
    join public.employees as e on e.organization_id = m.organization_id and e.user_id = m.user_id
    where m.user_id = '00000000-0000-4000-8000-000000002103'
      and m.organization_id = '10000000-0000-4000-8000-00000000210b'$$,
  $$values ('active'::text, true)$$,
  'Wanda stays active in B'
);
select results_eq(
  $$select m.status, e.left_at
    from public.memberships as m
    join public.employees as e on e.organization_id = m.organization_id and e.user_id = m.user_id
    where m.user_id = '00000000-0000-4000-8000-000000002103'
      and m.organization_id = '10000000-0000-4000-8000-00000000210a'$$,
  $$values ('suspended'::text, (now() at time zone 'Europe/Brussels')::date)$$,
  'Wanda is suspended in A with a last day'
);
select results_eq(
  $$select (select count(*) from auth.sessions where user_id = '00000000-0000-4000-8000-000000002103'),
      (select count(*) from auth.refresh_tokens where user_id = '00000000-0000-4000-8000-000000002103')$$,
  $$values (2::bigint, 2::bigint)$$,
  'Wanda keeps her sessions: they are shared with B'
);
select is(
  (select (metadata ->> 'sessions_revoked')::integer from public.audit_log
   where action = 'employee.offboarded' and entity_id = '40000000-0000-4000-8000-000000002103'),
  0,
  'the audit row says no session was ended'
);

-- 3. The self-export of someone who left ------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002103');
insert into doc select public.rpc_my_data_export();
select is(
  (select jsonb_array_length(value -> 'organizations') from doc),
  2,
  'Wanda''s export holds both organizations: the one she left and the one she works in'
);
select results_eq(
  $$select organization -> 'employee' ->> 'id'
    from doc, jsonb_array_elements(value -> 'organizations') as organization
    order by 1$$,
  $$values ('40000000-0000-4000-8000-000000002103'::text), ('40000000-0000-4000-8000-0000000021b3')$$,
  'it holds her own two records and nobody else''s'
);
select is(public.rpc_has_leaver_records(), true, 'Wanda has records at an employer she left');
reset role;
select is(
  (select count(distinct organization_id) from public.audit_log
   where action = 'employee.self_data_exported'
     and entity_id in ('40000000-0000-4000-8000-000000002103', '40000000-0000-4000-8000-0000000021b3')),
  2::bigint,
  'the download is audited in each organization'
);

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002107');
delete from doc;
insert into doc select public.rpc_my_data_export();
select results_eq(
  $$select jsonb_array_length(value -> 'organizations'), value -> 'organizations' -> 0 -> 'employee' ->> 'id' from doc$$,
  $$values (1, '40000000-0000-4000-8000-000000002107'::text)$$,
  'a leaver of their only employer gets a one-organization export'
);
select is(public.rpc_has_leaver_records(), true, 'Lena has records to download');

select pg_temp.login('00000000-0000-4000-8000-000000002109');
select throws_ok(
  $$select public.rpc_my_data_export()$$,
  '42501', 'not_authorized', 'a suspended member who never left (no last day) has no export'
);
select is(public.rpc_has_leaver_records(), false, 'and nothing to offer');
reset role;

select ok(
  private.anonymise_employee('40000000-0000-4000-8000-000000002108', (current_date - interval '5 years 1 day')::date),
  'u8, who left six years ago, is anonymised'
);
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002108');
select throws_ok(
  $$select public.rpc_my_data_export()$$,
  '42501', 'not_authorized', 'an anonymised leaver gets nothing'
);
select is(public.rpc_has_leaver_records(), false, 'an anonymised leaver has nothing to offer either');

-- 4. Sign out everywhere ---------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000002101', '1 minute');
select throws_ok(
  $$select public.rpc_sign_out_everywhere('40000000-0000-4000-8000-000000002103')$$,
  '42501', 'not_authorized', 'a former employer cannot sign out someone who left (suspended)'
);
select throws_ok(
  $$select public.rpc_sign_out_everywhere('40000000-0000-4000-8000-000000002109')$$,
  '42501', 'not_authorized', 'nor a suspended member who never left'
);
select is(
  public.rpc_sign_out_everywhere('40000000-0000-4000-8000-000000002110'),
  2,
  'the lost-phone lever still ends every session of an active member, also those used for B'
);
reset role;
select is(
  (select count(*) from public.audit_log
   where organization_id = '10000000-0000-4000-8000-00000000210b'
     and action in ('member.signed_out_everywhere', 'member.sessions_ended_elsewhere')),
  0::bigint,
  'nothing is written in the other employer''s log: it learns nothing about a second employer'
);
select is(
  (select count(*) from public.audit_log
   where action = 'member.signed_out_everywhere' and entity_id = '40000000-0000-4000-8000-000000002110'),
  1::bigint,
  'the signing organization has its normal row'
);

-- A press that raced offboarding is refused under the employee lock (Lena already left).
select throws_ok(
  $$select private.append_live_event('10000000-0000-4000-8000-00000000210a', '40000000-0000-4000-8000-000000002107',
      '20000000-0000-4000-8000-0000000021a1', 'clock_in', gen_random_uuid(), null, 'app',
      '00000000-0000-4000-8000-000000002107', null, null)$$,
  '42501', 'not_authorized', 'no clock event can be appended for someone who left'
);

-- 5. Another organization ----------------------------------------------------------------------

set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000002111', '1 minute');
select throws_ok(
  $$select public.rpc_offboard_employee('40000000-0000-4000-8000-000000002110')$$,
  '42501', 'not_authorized', 'the owner of org C cannot offboard an org A employee'
);
select throws_ok(
  $$select public.rpc_sign_out_everywhere('40000000-0000-4000-8000-000000002110')$$,
  '42501', 'not_authorized', 'nor sign them out'
);
delete from doc;
insert into doc select public.rpc_my_data_export();
select results_eq(
  $$select jsonb_array_length(value -> 'organizations'), value -> 'organizations' -> 0 -> 'employee' ->> 'id' from doc$$,
  $$values (1, '40000000-0000-4000-8000-000000002111'::text)$$,
  'another organization''s export holds only its own person'
);
select is(public.rpc_has_leaver_records(), false, 'org C''s owner has nothing to download');

set local role anon;
set local "request.jwt.claims" = '{"role":"anon"}';
select throws_ok(
  $$select public.rpc_has_leaver_records()$$,
  '42501', null, 'anon cannot ask'
);

select * from finish();
rollback;
