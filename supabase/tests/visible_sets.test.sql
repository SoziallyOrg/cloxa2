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

-- What the policies say now against what they said before 20261228050001: per table, the ids a
-- caller gets through RLS and the ids the old rule gives, asked row by row as the table owner with
-- the same JWT. audit_log is compared with the old rule plus "owner or admin".
create temporary table rules (tbl text primary key, key text, old_rule text) on commit drop;
insert into rules values
  ('employees', 't.id::text', 'private.can_see_employee(t.id)'),
  ('clock_events', 't.id::text', 'private.can_see_employee(t.employee_id)'),
  ('correction_requests', 't.id::text', 'private.can_see_employee(t.employee_id)'),
  ('schedules', 't.id::text', 'private.can_see_employee(t.employee_id)'),
  ('employee_pins', 't.employee_id::text', 'private.can_see_employee(t.employee_id)'),
  ('employee_module_data', 't.employee_id::text || t.module', 'private.can_see_employee(t.employee_id)'),
  ('site_assignments', 't.id::text',
    '(t.employee_id is not null and private.can_see_employee(t.employee_id))
     or (t.membership_id is not null and t.membership_id = (private.current_membership(t.organization_id)).id)
     or (private.is_privileged(t.organization_id)
       and (private.current_membership(t.organization_id)).role in (''owner'', ''admin''))'),
  ('memberships', 't.id::text',
    't.user_id = (select auth.uid())
     or (private.is_privileged(t.organization_id)
       and (private.current_membership(t.organization_id)).role in (''owner'', ''admin''))'),
  ('audit_log', 't.id::text',
    'private.is_privileged(t.organization_id)
     and (private.current_membership(t.organization_id)).role in (''owner'', ''admin'')');

create temporary table seen (label text, tbl text, n integer) on commit drop;

-- Signs in, reads every table as authenticated, and returns each difference in either direction.
create function pg_temp.differences(
  p_label text, p_sub text, p_mfa_age interval default null, p_extra jsonb default '{}'
)
returns setof text
language plpgsql
as $$
declare
  v_rule record;
  v_new text[];
  v_old text[];
begin
  perform pg_temp.login(p_sub, p_mfa_age, p_extra);
  for v_rule in select rules.tbl, rules.key, rules.old_rule from rules order by rules.tbl loop
    execute 'set local role authenticated';
    execute format('select coalesce(array_agg(%s), ''{}'') from public.%I as t', v_rule.key, v_rule.tbl)
    into v_new;
    execute 'reset role';
    execute format(
      'select coalesce(array_agg(%s), ''{}'') from public.%I as t where %s', v_rule.key, v_rule.tbl, v_rule.old_rule
    ) into v_old;

    insert into seen values (p_label, v_rule.tbl, cardinality(v_new));
    return query
      (select v_rule.tbl || ': only the policy shows ' || id from unnest(v_new) as id
       except select v_rule.tbl || ': only the policy shows ' || id from unnest(v_old) as id)
      union all
      (select v_rule.tbl || ': the policy hides ' || id from unnest(v_old) as id
       except select v_rule.tbl || ': the policy hides ' || id from unnest(v_new) as id);
  end loop;
end;
$$;

create function pg_temp.plan_of(p_table text)
returns text
language plpgsql
as $$
declare
  v_line text;
  v_plan text := '';
begin
  for v_line in execute format('explain (costs off) select count(*) from public.%I', p_table) loop
    v_plan := v_plan || v_line || chr(10);
  end loop;
  return v_plan;
end;
$$;

select plan(21);

-- Fixtures (rolled back). Org A, sites A1, A2 and A3 (nobody). Logins:
--   u1 owner (A1)                       u7 employee (A2)
--   u2 admin without employee row       u8 leaver: suspended, out of service (A1)
--   u3 manager of A1, works at A2       u9 suspended manager of A1 (A1)
--   u4 manager of no site (A1)          u10 invited admin
--   u5 manager of A1 and A2 (A1)        u11 manager of A2 (A2), and employee in org B
--   u6 employee (A1 and A2)             u12 owner of org B; u13 no membership
-- Without login: e14 (A1), e15 out of service (A2), e16 on no site.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000050' || lpad(n::text, 2, '0'))::uuid, 'visible-u' || n || '@example.test'
from generate_series(1, 13) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000500a', 'Visible Org A'),
  ('10000000-0000-4000-8000-00000000500b', 'Visible Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000050a1', '10000000-0000-4000-8000-00000000500a', 'Site A1'),
  ('20000000-0000-4000-8000-0000000050a2', '10000000-0000-4000-8000-00000000500a', 'Site A2'),
  ('20000000-0000-4000-8000-0000000050a3', '10000000-0000-4000-8000-00000000500a', 'Site A3'),
  ('20000000-0000-4000-8000-0000000050b1', '10000000-0000-4000-8000-00000000500b', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-0000000050' || member.id)::uuid,
  ('10000000-0000-4000-8000-00000000500' || member.org)::uuid,
  ('00000000-0000-4000-8000-0000000050' || member.login)::uuid, member.role, member.status
from (values
  ('01', 'a', '01', 'owner', 'active'),
  ('02', 'a', '02', 'admin', 'active'),
  ('03', 'a', '03', 'manager', 'active'),
  ('04', 'a', '04', 'manager', 'active'),
  ('05', 'a', '05', 'manager', 'active'),
  ('06', 'a', '06', 'employee', 'active'),
  ('07', 'a', '07', 'employee', 'active'),
  ('08', 'a', '08', 'employee', 'suspended'),
  ('09', 'a', '09', 'manager', 'suspended'),
  ('10', 'a', '10', 'admin', 'invited'),
  ('11', 'a', '11', 'manager', 'active'),
  ('51', 'b', '11', 'employee', 'active'),
  ('52', 'b', '12', 'owner', 'active')
) as member (id, org, login, role, status);

create temporary table people (id text, org text, login text, sites text[], in_service boolean) on commit drop;
insert into people values
  ('01', 'a', '01', '{a1}', true),
  ('03', 'a', '03', '{a2}', true),
  ('04', 'a', '04', '{a1}', true),
  ('05', 'a', '05', '{a1}', true),
  ('06', 'a', '06', '{a1,a2}', true),
  ('07', 'a', '07', '{a2}', true),
  ('08', 'a', '08', '{a1}', false),
  ('09', 'a', '09', '{a1}', true),
  ('11', 'a', '11', '{a2}', true),
  ('14', 'a', null, '{a1}', true),
  ('15', 'a', null, '{a2}', false),
  ('16', 'a', null, '{}', true),
  ('51', 'b', '11', '{b1}', true),
  ('52', 'b', '12', '{b1}', true);

insert into public.employees (id, organization_id, user_id, display_name, active, left_at)
select ('40000000-0000-4000-8000-0000000050' || id)::uuid, ('10000000-0000-4000-8000-00000000500' || org)::uuid,
  ('00000000-0000-4000-8000-0000000050' || login)::uuid, 'Visible ' || id, in_service,
  case when not in_service then current_date - 10 end
from people;

insert into public.site_assignments (organization_id, site_id, employee_id)
select ('10000000-0000-4000-8000-00000000500' || people.org)::uuid, ('20000000-0000-4000-8000-0000000050' || site)::uuid,
  ('40000000-0000-4000-8000-0000000050' || people.id)::uuid
from people, unnest(people.sites) as site;

insert into public.site_assignments (organization_id, site_id, membership_id)
select '10000000-0000-4000-8000-00000000500a', ('20000000-0000-4000-8000-0000000050' || managed.site)::uuid,
  ('30000000-0000-4000-8000-0000000050' || managed.member)::uuid
from (values ('03', 'a1'), ('05', 'a1'), ('05', 'a2'), ('09', 'a1'), ('11', 'a2')) as managed (member, site);

-- One row per person in every table about people.
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
select ('10000000-0000-4000-8000-00000000500' || org)::uuid,
  ('20000000-0000-4000-8000-0000000050' || coalesce(sites[1], 'a3'))::uuid,
  ('40000000-0000-4000-8000-0000000050' || id)::uuid, 'clock_in', now(), 'app',
  '00000000-0000-4000-8000-000000005001', gen_random_uuid()
from people order by id;

insert into public.correction_requests (organization_id, employee_id, requested_by, kind, reason)
select ('10000000-0000-4000-8000-00000000500' || org)::uuid, ('40000000-0000-4000-8000-0000000050' || id)::uuid,
  '00000000-0000-4000-8000-000000005001', 'add', 'Vergeten'
from people;

insert into public.schedules (organization_id, employee_id, version, valid_from, pattern, created_by)
select ('10000000-0000-4000-8000-00000000500' || org)::uuid, ('40000000-0000-4000-8000-0000000050' || id)::uuid,
  1, current_date, '{"mon": [{"start": "08:00", "end": "12:00"}]}', '00000000-0000-4000-8000-000000005001'
from people;

insert into public.employee_pins (organization_id, employee_id, pin_hash, set_by)
select ('10000000-0000-4000-8000-00000000500' || people.org)::uuid, ('40000000-0000-4000-8000-0000000050' || people.id)::uuid,
  hashed.pin, '00000000-0000-4000-8000-000000005001'
from people cross join (select crypt('1357', gen_salt('bf', 10)) as pin) as hashed;

insert into public.employee_module_data (organization_id, employee_id, module, data, updated_by)
select ('10000000-0000-4000-8000-00000000500' || org)::uuid, ('40000000-0000-4000-8000-0000000050' || id)::uuid,
  'interim', '{"agency_name": "Uitzend A"}', '00000000-0000-4000-8000-000000005001'
from people;

do $$
begin
  perform private.write_audit('10000000-0000-4000-8000-00000000500a', 'test.first', 'organization', null);
  perform private.write_audit('10000000-0000-4000-8000-00000000500a', 'test.second', 'organization', null);
  perform private.write_audit('10000000-0000-4000-8000-00000000500b', 'test.first', 'organization', null);
end;
$$;

-- Old rule and policy, both ways ----------------------------------------------------------------

select is_empty($$select pg_temp.differences('01 owner', '00000000-0000-4000-8000-000000005001', '1 minute')$$, 'owner: same rows');
select is_empty($$select pg_temp.differences('02 owner, no MFA', '00000000-0000-4000-8000-000000005001')$$, 'owner without MFA: same rows');
select is_empty($$select pg_temp.differences('03 owner, MFA 13 hours old', '00000000-0000-4000-8000-000000005001', '13 hours')$$, 'owner with an old MFA: same rows');
select is_empty(
  $$select pg_temp.differences('04 owner, session revoked', '00000000-0000-4000-8000-000000005001', '1 minute',
    '{"session_id": "99999999-0000-4000-8000-000000005001"}')$$,
  'owner whose session is gone: same rows'
);
select is_empty($$select pg_temp.differences('05 admin', '00000000-0000-4000-8000-000000005002', '1 minute')$$, 'admin: same rows');
select is_empty($$select pg_temp.differences('06 admin, no MFA', '00000000-0000-4000-8000-000000005002')$$, 'admin without MFA: same rows');
select is_empty($$select pg_temp.differences('07 manager of A1', '00000000-0000-4000-8000-000000005003', '1 minute')$$, 'manager of one site: same rows');
select is_empty($$select pg_temp.differences('08 manager of A1, no MFA', '00000000-0000-4000-8000-000000005003')$$, 'manager without MFA: same rows');
select is_empty($$select pg_temp.differences('09 manager of no site', '00000000-0000-4000-8000-000000005004', '1 minute')$$, 'manager without sites: same rows');
select is_empty($$select pg_temp.differences('10 manager of A1 and A2', '00000000-0000-4000-8000-000000005005', '1 minute')$$, 'manager of two sites: same rows');
select is_empty($$select pg_temp.differences('11 employee', '00000000-0000-4000-8000-000000005006')$$, 'employee: same rows');
select is_empty($$select pg_temp.differences('12 employee with MFA', '00000000-0000-4000-8000-000000005006', '1 minute')$$, 'employee with MFA: same rows');
select is_empty($$select pg_temp.differences('13 leaver', '00000000-0000-4000-8000-000000005008', '1 minute')$$, 'leaver: same rows');
select is_empty($$select pg_temp.differences('14 suspended manager', '00000000-0000-4000-8000-000000005009', '1 minute')$$, 'suspended manager: same rows');
select is_empty($$select pg_temp.differences('15 invited admin', '00000000-0000-4000-8000-000000005010', '1 minute')$$, 'invited admin: same rows');
select is_empty($$select pg_temp.differences('16 manager in A, employee in B', '00000000-0000-4000-8000-000000005011', '1 minute')$$, 'manager in one organization and employee in another: same rows');
select is_empty($$select pg_temp.differences('17 the same, no MFA', '00000000-0000-4000-8000-000000005011')$$, 'the same person without MFA: same rows');
select is_empty($$select pg_temp.differences('18 owner of B', '00000000-0000-4000-8000-000000005012', '1 minute')$$, 'owner of the other organization: same rows');
select is_empty($$select pg_temp.differences('19 no membership', '00000000-0000-4000-8000-000000005013', '1 minute')$$, 'a login without membership: same rows');

-- And the numbers themselves, so "the same" is not "nothing".
select results_eq(
  $$select label, max(n) filter (where tbl = 'employees'), max(n) filter (where tbl = 'clock_events'),
      max(n) filter (where tbl = 'audit_log')
    from seen group by label order by label$$,
  $$values
    ('01 owner', 12, 12, 2),
    ('02 owner, no MFA', 1, 1, 0),
    ('03 owner, MFA 13 hours old', 1, 1, 0),
    ('04 owner, session revoked', 1, 1, 0),
    ('05 admin', 12, 12, 2),
    ('06 admin, no MFA', 0, 0, 0),
    ('07 manager of A1', 8, 8, 0),
    ('08 manager of A1, no MFA', 1, 1, 0),
    ('09 manager of no site', 1, 1, 0),
    ('10 manager of A1 and A2', 11, 11, 0),
    ('11 employee', 1, 1, 0),
    ('12 employee with MFA', 1, 1, 0),
    ('13 leaver', 0, 0, 0),
    ('14 suspended manager', 0, 0, 0),
    ('15 invited admin', 0, 0, 0),
    ('16 manager in A, employee in B', 6, 6, 0),
    ('17 the same, no MFA', 2, 2, 0),
    ('18 owner of B', 2, 2, 1),
    ('19 no membership', 0, 0, 0)$$,
  'each caller sees exactly the people (and only owners and admins the log) they should'
);

-- Once per query -----------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000005001', '1 minute');
set local role authenticated;
select is(
  array(
    select tbl
    from unnest(array[
      'audit_log', 'clock_events', 'correction_requests', 'employee_module_data', 'employee_pins', 'employees',
      'memberships', 'schedules', 'site_assignments'
    ]) as tbl
    where pg_temp.plan_of(tbl) !~ 'hashed SubPlan'
      or pg_temp.plan_of(tbl) ~ 'can_see_employee|is_privileged'
  ),
  '{}'::text[],
  'the policies look rows up in one hashed set instead of calling a function per row'
);
reset role;

select * from finish();
rollback;
