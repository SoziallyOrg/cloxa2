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
create function pg_temp.login(p_sub text, p_mfa_age interval default null)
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
    'aal', case when p_mfa_age is null then 'aal1' else 'aal2' end,
    'amr', case
      when p_mfa_age is null then jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', v_now))
      else jsonb_build_array(
        jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now() - p_mfa_age)::bigint),
        jsonb_build_object('method', 'otp', 'timestamp', v_now))
    end
  )::text, true);
end;
$$;

create function pg_temp.add_events(p_site uuid, variadic p_items text[])
returns jsonb
language sql
as $$
  select jsonb_build_object('events', jsonb_agg(jsonb_build_object(
    'type', split_part(item, '@', 1),
    'occurred_at', now() - split_part(item, '@', 2)::interval,
    'site_id', p_site
  ) order by ordinal))
  from unnest(p_items) with ordinality as items (item, ordinal);
$$;

create function pg_temp.adjust_to(p_target uuid, p_ago interval)
returns jsonb
language sql
as $$
  select jsonb_build_object('events', jsonb_build_array(
    jsonb_build_object('target_event_id', p_target, 'occurred_at', now() - p_ago)));
$$;

-- One correction out of an rpc_export_corrections answer.
create function pg_temp.pick(p_items jsonb, p_id uuid)
returns jsonb
language sql
as $$
  select item.value
  from jsonb_array_elements(p_items) as item (value)
  where item.value ->> 'id' = p_id::text;
$$;

-- The ids of an answer, in the order returned.
create function pg_temp.ids_of(p_items jsonb)
returns text[]
language sql
as $$
  select coalesce(array_agg(item.value ->> 'id' order by item.ordinal), '{}')
  from jsonb_array_elements(p_items) with ordinality as item (value, ordinal);
$$;

-- v2 export content as the web server would send it.
create function pg_temp.ev(p_id text, p_type text, p_site text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'id', p_id, 'type', p_type,
    'occurred_utc', '2026-09-01T10:00:00.000Z', 'occurred_local', '2026-09-01T12:00:00+02:00',
    'site_id', p_site, 'site_name', 'Site');
$$;

create function pg_temp.corr(p_id text, p_employee text, p_kind text, p_origin text, p_decision text, p_changes jsonb)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'id', p_id, 'employee_id', p_employee, 'employee_code', null, 'employee_name', 'x',
    'kind', p_kind, 'origin', p_origin,
    'requested_utc', '2026-09-02T07:00:00.000Z', 'requested_local', '2026-09-02T09:00:00+02:00',
    'requested_by', jsonb_build_object('name', 'x', 'role', 'manager'),
    'reason', 'r', 'decision', p_decision,
    'decided_utc', '2026-09-02T07:00:00.000Z', 'decided_local', '2026-09-02T09:00:00+02:00',
    'decided_by', jsonb_build_object('name', 'y', 'role', 'owner'),
    'decision_note', null, 'changes', p_changes);
$$;

create function pg_temp.row2(p_employee text, p_day text, p_site text, p_refs jsonb)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'employee_id', p_employee, 'day', p_day,
    'shifts', jsonb_build_array(jsonb_build_object('site_id', p_site, 'correction_ids', p_refs)));
$$;

create function pg_temp.row1(p_employee text, p_day text, p_site text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'employee_id', p_employee, 'day', p_day,
    'shifts', jsonb_build_array(jsonb_build_object('site_id', p_site)));
$$;

create function pg_temp.content2(
  p_org text, p_created_by text, p_site_ids jsonb, p_rows jsonb, p_corrections jsonb
)
returns text
language sql
as $$
  select jsonb_build_object(
    'format_version', 'cloxa.export.v2',
    'organization_id', p_org,
    'created_by', p_created_by,
    'period', jsonb_build_object('from', '2026-09-01', 'to', '2026-09-30', 'timezone', 'Europe/Brussels'),
    'site_ids', p_site_ids,
    'rows', p_rows,
    'corrections', p_corrections
  )::text;
$$;

create function pg_temp.content1(p_org text, p_created_by text, p_extra jsonb)
returns text
language sql
as $$
  select (jsonb_build_object(
    'format_version', 'cloxa.export.v1',
    'organization_id', p_org,
    'created_by', p_created_by,
    'period', jsonb_build_object('from', '2026-09-01', 'to', '2026-09-30', 'timezone', 'Europe/Brussels'),
    'site_ids', null,
    'rows', '[]'::jsonb
  ) || p_extra)::text;
$$;

select plan(67);

-- Fixtures (rolled back). Org A: owner u1 (Olivia Owner), manager u2 (Mia Manager,
-- manages A1), employee u3 (Ann, A1), employee u4 (Dirk, A2), admin u5. e8
-- anonymised (A1, no login). Org B: owner u6, employee u7.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-000000000ec' || n)::uuid, 'export-corrections-u' || n || '@example.test'
from generate_series(1, 7) as n;

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-000000000eca', 'Export Corrections Org A'),
  ('10000000-0000-4000-8000-000000000ecb', 'Export Corrections Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-00000000eca1', '10000000-0000-4000-8000-000000000eca', 'Site A1'),
  ('20000000-0000-4000-8000-00000000eca2', '10000000-0000-4000-8000-000000000eca', 'Site A2'),
  ('20000000-0000-4000-8000-00000000ecb1', '10000000-0000-4000-8000-000000000ecb', 'Site B1');

insert into public.memberships (id, organization_id, user_id, role, status)
select ('30000000-0000-4000-8000-000000000ec' || n)::uuid,
  case when n >= 6 then '10000000-0000-4000-8000-000000000ecb' else '10000000-0000-4000-8000-000000000eca' end::uuid,
  ('00000000-0000-4000-8000-000000000ec' || n)::uuid,
  (array['owner', 'manager', 'employee', 'employee', 'admin', 'owner', 'employee'])[n],
  'active'
from generate_series(1, 7) as n;

insert into public.employees (id, organization_id, user_id, display_name)
select ('40000000-0000-4000-8000-000000000ec' || n)::uuid,
  case when n >= 6 then '10000000-0000-4000-8000-000000000ecb' else '10000000-0000-4000-8000-000000000eca' end::uuid,
  ('00000000-0000-4000-8000-000000000ec' || n)::uuid,
  (array['Olivia Owner', 'Mia Manager', 'Ann Peeters', 'Dirk Janssens', 'Ad Admin', 'Bea Owner', 'Bram Employee'])[n]
from generate_series(1, 7) as n;

insert into public.employees (id, organization_id, user_id, display_name, active, left_at, anonymised_at) values
  ('40000000-0000-4000-8000-000000000ec8', '10000000-0000-4000-8000-000000000eca', null, 'Voormalig medewerker 0a1b2c', false, current_date - 3, now());

insert into public.site_assignments (organization_id, site_id, employee_id, membership_id) values
  ('10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca1', '40000000-0000-4000-8000-000000000ec3', null),
  ('10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca2', '40000000-0000-4000-8000-000000000ec4', null),
  ('10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca1', '40000000-0000-4000-8000-000000000ec8', null),
  ('10000000-0000-4000-8000-000000000ecb', '20000000-0000-4000-8000-00000000ecb1', '40000000-0000-4000-8000-000000000ec7', null),
  ('10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca1', null, '30000000-0000-4000-8000-000000000ec2');

-- An agency for the agency-export checks: Ann is an interim worker of Uitzend A.
update public.employees set statute = 'interim' where id = '40000000-0000-4000-8000-000000000ec3';
insert into public.org_modules (organization_id, module, enabled, updated_by) values
  ('10000000-0000-4000-8000-000000000eca', 'interim', true, '00000000-0000-4000-8000-000000000ec1');
insert into public.employee_module_data (organization_id, employee_id, module, data, updated_by) values
  ('10000000-0000-4000-8000-000000000eca', '40000000-0000-4000-8000-000000000ec3', 'interim',
   '{"agency_name": "Uitzend A"}', '00000000-0000-4000-8000-000000000ec1');

-- Past events through the append trigger (source correction keeps the given time,
-- so the chains stay valid). e3: a shift yesterday at A1. e4: one at A2.
insert into public.clock_events (
  id, organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key, prev_hash, hash
)
select id::uuid, org::uuid, site::uuid, employee::uuid, type, now() - ago::interval, 'correction',
  '00000000-0000-4000-8000-000000000ec1', gen_random_uuid(), '\x00', '\x00'
from (values
  ('e0000000-0000-4000-8000-00000000ec31', '10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca1', '40000000-0000-4000-8000-000000000ec3', 'clock_in', '30 hours'),
  ('e0000000-0000-4000-8000-00000000ec32', '10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca1', '40000000-0000-4000-8000-000000000ec3', 'clock_out', '22 hours'),
  ('e0000000-0000-4000-8000-00000000ec41', '10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca2', '40000000-0000-4000-8000-000000000ec4', 'clock_in', '30 hours'),
  ('e0000000-0000-4000-8000-00000000ec42', '10000000-0000-4000-8000-000000000eca', '20000000-0000-4000-8000-00000000eca2', '40000000-0000-4000-8000-000000000ec4', 'clock_out', '22 hours')
) as fixture (id, org, site, employee, type, ago);

-- Decided requests written directly (as the superuser, before the first RPC),
-- so they are the oldest rows: an anonymised employee whose row still holds
-- text, an A2 employee, and an employee of org B.
insert into public.correction_requests (
  id, organization_id, employee_id, requested_by, kind, proposed, reason, status, decided_by, decided_at,
  decision_note, origin, created_at
) values
  ('c0000000-0000-4000-8000-00000000ec08', '10000000-0000-4000-8000-000000000eca',
   '40000000-0000-4000-8000-000000000ec8', '00000000-0000-4000-8000-000000000ecf', 'add',
   jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
     'type', 'clock_out', 'occurred_at', now() - interval '25 hours',
     'site_id', '20000000-0000-4000-8000-00000000eca1'))),
   'geheime reden', 'approved', '00000000-0000-4000-8000-000000000ecf', now(), 'geheime notitie', 'manager',
   now() - interval '2 days'),
  ('c0000000-0000-4000-8000-00000000ec04', '10000000-0000-4000-8000-000000000eca',
   '40000000-0000-4000-8000-000000000ec4', '00000000-0000-4000-8000-000000000ec1', 'add',
   jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
     'type', 'break_start', 'occurred_at', now() - interval '26 hours',
     'site_id', '20000000-0000-4000-8000-00000000eca2'))),
   'Pauze vergeten', 'approved', '00000000-0000-4000-8000-000000000ec1', now(), null, 'manager',
   now() - interval '1 day'),
  ('c0000000-0000-4000-8000-00000000ec09', '10000000-0000-4000-8000-000000000eca',
   '40000000-0000-4000-8000-000000000ec3', '00000000-0000-4000-8000-000000000ec1', 'add',
   jsonb_build_object('events', jsonb_build_array(
     jsonb_build_object('type', 'clock_in', 'occurred_at', now() - interval '11 hours',
       'site_id', '20000000-0000-4000-8000-00000000eca1'),
     jsonb_build_object('type', 'clock_out', 'occurred_at', now() - interval '10 hours',
       'site_id', '20000000-0000-4000-8000-00000000eca2'))),
   'Twee locaties', 'approved', '00000000-0000-4000-8000-000000000ec1', now(), null, 'manager',
   now() - interval '12 hours'),
  ('c0000000-0000-4000-8000-00000000ec07', '10000000-0000-4000-8000-000000000ecb',
   '40000000-0000-4000-8000-000000000ec7', '00000000-0000-4000-8000-000000000ec6', 'add',
   jsonb_build_object('events', jsonb_build_array(jsonb_build_object(
     'type', 'clock_out', 'occurred_at', now() - interval '25 hours',
     'site_id', '20000000-0000-4000-8000-00000000ecb1'))),
   'Andere organisatie', 'approved', '00000000-0000-4000-8000-000000000ec6', now(), null, 'manager',
   now() - interval '2 days');

create temporary table r (label text primary key, id uuid) on commit drop;
grant select, insert on r to authenticated;
create temporary table answer (label text primary key, items jsonb) on commit drop;
grant select, insert on answer to authenticated;

-- Structure -----------------------------------------------------------------------------

select has_function('public', 'rpc_export_corrections', 'rpc_export_corrections exists');
select ok(
  not has_function_privilege('anon', 'public.rpc_export_corrections(uuid,timestamptz,timestamptz,uuid[],integer,timestamptz)', 'execute')
    and has_function_privilege('authenticated', 'public.rpc_export_corrections(uuid,timestamptz,timestamptz,uuid[],integer,timestamptz)', 'execute')
    and not has_function_privilege('authenticated', 'private.export_corrections(uuid,timestamptz,timestamptz,uuid[],integer,timestamptz)', 'execute'),
  'only the public wrapper is executable, and only by authenticated'
);

-- Corrections made through the real RPCs -----------------------------------------------------

set local role authenticated;

-- R1: manager Mia moves the clock-out (manager origin, approved at once).
select pg_temp.login('00000000-0000-4000-8000-000000000ec2', '1 minute');
insert into r select 'R1', (public.rpc_manager_correct(
  '40000000-0000-4000-8000-000000000ec3', 'adjust', array['e0000000-0000-4000-8000-00000000ec32'::uuid],
  pg_temp.adjust_to('e0000000-0000-4000-8000-00000000ec32', '21 hours'), 'Later vertrokken')).id;

-- R2 (approved by the owner), R3 (rejected by the manager), R4 (stays pending), R5 (withdrawn): Ann asks.
select pg_temp.login('00000000-0000-4000-8000-000000000ec3');
insert into r select 'R2', (public.rpc_request_correction(
  'add', '{}', pg_temp.add_events('20000000-0000-4000-8000-00000000eca1', 'clock_in@10 hours', 'clock_out@9 hours'),
  'Tweede shift vergeten')).id;
insert into r select 'R3', (public.rpc_request_correction(
  'adjust', array['e0000000-0000-4000-8000-00000000ec31'::uuid],
  pg_temp.adjust_to('e0000000-0000-4000-8000-00000000ec31', '32 hours'), 'Te laat gestart')).id;
insert into r select 'R4', (public.rpc_request_correction(
  'add', '{}', pg_temp.add_events('20000000-0000-4000-8000-00000000eca1', 'clock_in@6 hours', 'clock_out@5 hours'),
  'Nog open')).id;
insert into r select 'R5', (public.rpc_request_correction(
  'add', '{}', pg_temp.add_events('20000000-0000-4000-8000-00000000eca1', 'clock_in@4 hours', 'clock_out@3 hours'),
  'Ingetrokken')).id;
select public.rpc_withdraw_correction((select id from r where label = 'R5'));

select pg_temp.login('00000000-0000-4000-8000-000000000ec1', '1 minute');
select public.rpc_decide_correction((select id from r where label = 'R2'), 'approved', null);
select pg_temp.login('00000000-0000-4000-8000-000000000ec2', '1 minute');
select public.rpc_decide_correction((select id from r where label = 'R3'), 'rejected', 'Klopt niet met de kiosk');

-- The owner: the whole organization ---------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000ec1', '1 minute');
insert into answer select 'owner_all', public.rpc_export_corrections(
  '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day', null);

select is(
  pg_temp.ids_of((select items from answer where label = 'owner_all')),
  array[
    'c0000000-0000-4000-8000-00000000ec08', 'c0000000-0000-4000-8000-00000000ec04',
    'c0000000-0000-4000-8000-00000000ec09',
    (select id::text from r where label = 'R1'), (select id::text from r where label = 'R2'),
    (select id::text from r where label = 'R3')],
  'approved and rejected corrections are returned, oldest request first; pending and withdrawn ones and other tenants are not'
);

select results_eq(
  $$select item ->> 'kind', item ->> 'origin', item ->> 'status', item ->> 'reason',
      item -> 'requested_by', item -> 'decided_by'
    from (select pg_temp.pick((select items from answer where label = 'owner_all'), (select id from r where label = 'R1')) as item) as picked$$,
  $$values ('adjust'::text, 'manager'::text, 'approved'::text, 'Later vertrokken'::text,
    '{"name": "Mia Manager", "role": "manager"}'::jsonb, '{"name": "Mia Manager", "role": "manager"}'::jsonb)$$,
  'a manager-origin correction names the manager as requester and decider, with role'
);

select results_eq(
  $$select item -> 'originals' -> 0 ->> 'id', item -> 'originals' -> 0 ->> 'type', item -> 'originals' -> 0 ->> 'site_id',
      jsonb_array_length(item -> 'results'), item -> 'results' -> 0 ->> 'supersedes_event_id', item -> 'results' -> 0 ->> 'type',
      item -> 'proposed' -> 0 ->> 'target_event_id'
    from (select pg_temp.pick((select items from answer where label = 'owner_all'), (select id from r where label = 'R1')) as item) as picked$$,
  $$values ('e0000000-0000-4000-8000-00000000ec32'::text, 'clock_out'::text, '20000000-0000-4000-8000-00000000eca1'::text,
    1, 'e0000000-0000-4000-8000-00000000ec32'::text, 'clock_out'::text, 'e0000000-0000-4000-8000-00000000ec32'::text)$$,
  'an adjust carries the original event and the event that superseded it, with ids'
);

select results_eq(
  $$select item ->> 'origin', item ->> 'status', item -> 'requested_by', item -> 'decided_by', item -> 'originals',
      jsonb_array_length(item -> 'results'), item -> 'results' -> 0 ->> 'type', item -> 'results' -> 1 ->> 'type'
    from (select pg_temp.pick((select items from answer where label = 'owner_all'), (select id from r where label = 'R2')) as item) as picked$$,
  $$values ('employee'::text, 'approved'::text, '{"name": "Ann Peeters", "role": "employee"}'::jsonb,
    '{"name": "Olivia Owner", "role": "owner"}'::jsonb, '[]'::jsonb, 2, 'clock_in'::text, 'clock_out'::text)$$,
  'an employee request approved by the owner: requester is the employee, no original, two events appended'
);

select results_eq(
  $$select item ->> 'status', item ->> 'decision_note', item -> 'results', item -> 'decided_by' ->> 'name',
      item -> 'proposed' -> 0 ->> 'target_event_id'
    from (select pg_temp.pick((select items from answer where label = 'owner_all'), (select id from r where label = 'R3')) as item) as picked$$,
  $$values ('rejected'::text, 'Klopt niet met de kiosk'::text, '[]'::jsonb, 'Mia Manager'::text,
    'e0000000-0000-4000-8000-00000000ec31'::text)$$,
  'a rejected request keeps its note and what it asked for, and has no resulting events'
);

-- Anonymised employee ---------------------------------------------------------------------

select results_eq(
  $$select item ->> 'reason', item ->> 'decision_note', item ->> 'employee_id', item -> 'requested_by', item -> 'decided_by'
    from (select pg_temp.pick((select items from answer where label = 'owner_all'), 'c0000000-0000-4000-8000-00000000ec08') as item) as picked$$,
  $$values (null::text, null::text, '40000000-0000-4000-8000-000000000ec8'::text,
    '{"name": null, "role": null}'::jsonb, '{"name": null, "role": null}'::jsonb)$$,
  'reason and note of an anonymised employee are never returned, even when the row still holds text; actors without an account have no name or role'
);

select is(
  (select count(*) from public.correction_requests where id = 'c0000000-0000-4000-8000-00000000ec08' and reason = 'geheime reden'),
  1::bigint, '(the stored row of the anonymised employee did hold text, so the redaction is the function''s)'
);

select ok(
  (select items::text from answer where label = 'owner_all') !~* '@|example\.test',
  'actors are a name and a role: no e-mail address anywhere in the answer'
);

-- Cross-tenant -------------------------------------------------------------------------------

select ok(
  (select items::text from answer where label = 'owner_all') not like '%c0000000-0000-4000-8000-00000000ec07%'
    and (select items::text from answer where label = 'owner_all') not like '%40000000-0000-4000-8000-000000000ec7%',
  'nothing of org B appears in an org A answer'
);
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000ecb', now() - interval '5 days', now() + interval '1 day', null)$$,
  '42501', 'not_authorized', 'the owner of org A cannot read the history of org B'
);

-- Site scope --------------------------------------------------------------------------------

insert into answer select 'owner_a1', public.rpc_export_corrections(
  '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
  array['20000000-0000-4000-8000-00000000eca1']::uuid[]);
select is(
  pg_temp.ids_of((select items from answer where label = 'owner_a1')),
  array[
    'c0000000-0000-4000-8000-00000000ec08', 'c0000000-0000-4000-8000-00000000ec09',
    (select id::text from r where label = 'R1'), (select id::text from r where label = 'R2'),
    (select id::text from r where label = 'R3')],
  'with a site list only corrections that touch one of those sites are returned'
);
select is(
  pg_temp.ids_of(public.rpc_export_corrections(
    '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
    array['20000000-0000-4000-8000-00000000eca2']::uuid[])),
  array['c0000000-0000-4000-8000-00000000ec04', 'c0000000-0000-4000-8000-00000000ec09'],
  'site A2 holds the A2 employee''s correction and the one that has a side at A2'
);

select pg_temp.login('00000000-0000-4000-8000-000000000ec2', '1 minute');
insert into answer select 'manager_a1', public.rpc_export_corrections(
  '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
  array['20000000-0000-4000-8000-00000000eca1']::uuid[]);
select is(
  pg_temp.ids_of((select items from answer where label = 'manager_a1')),
  pg_temp.ids_of((select items from answer where label = 'owner_a1')),
  'a manager of A1 gets the A1 history of the employees they see'
);
select results_eq(
  $$select item -> 'decided_by'
    from (select pg_temp.pick((select items from answer where label = 'manager_a1'), (select id from r where label = 'R2')) as item) as picked$$,
  $$values ('{"name": "Olivia Owner", "role": "owner"}'::jsonb)$$,
  'the manager sees who decided even when the decider is outside their scope (no e-mail)'
);
select results_eq(
  $$select item -> 'proposed' -> 0 ->> 'site_id', item -> 'proposed' -> 1 ->> 'site_id'
    from (select pg_temp.pick((select items from answer where label = 'manager_a1'), 'c0000000-0000-4000-8000-00000000ec09') as item) as picked$$,
  $$values ('20000000-0000-4000-8000-00000000eca1'::text, '20000000-0000-4000-8000-00000000eca2'::text)$$,
  'accepted: a correction with a side at a managed and a side at an unmanaged site is returned whole to the manager (they see the employee anyway)'
);
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
    array['20000000-0000-4000-8000-00000000eca2']::uuid[])$$,
  '42501', 'site_not_visible', 'a manager cannot ask for a site they do not manage'
);
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day', null)$$,
  '42501', 'site_not_visible', 'a manager cannot ask for the whole organization'
);
select is(
  pg_temp.ids_of(public.rpc_export_corrections(
    '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
    array['20000000-0000-4000-8000-00000000eca1', '20000000-0000-4000-8000-00000000eca1']::uuid[])),
  pg_temp.ids_of((select items from answer where label = 'owner_a1')),
  'a repeated site in the list changes nothing'
);

-- Window, cap, access -----------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000ec1', '1 minute');
select is(
  public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '40 days', now() - interval '30 days', null),
  '[]'::jsonb, 'corrections that touch nothing in the window are not returned'
);
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now(), now(), null)$$,
  '22023', 'invalid_period', 'an empty window is refused'
);
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '80 days', now(), null)$$,
  '22023', 'invalid_period', 'a window above 70 days is refused'
);
select is(
  jsonb_array_length(public.rpc_export_corrections(
    '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day', null, 6)),
  6, 'exactly as many as the cap is fine'
);
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day', null, 5)$$,
  '54000', 'too_many_corrections', 'one more than the cap is refused, not cut off'
);

-- The cut-off: now() is the start of this transaction, so the requests the RPCs
-- above decided (clock_timestamp) lie after it and the fixtures (now()) before.
select is(
  pg_temp.ids_of(public.rpc_export_corrections(
    '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day', null, 5000, now())),
  array['c0000000-0000-4000-8000-00000000ec08', 'c0000000-0000-4000-8000-00000000ec04', 'c0000000-0000-4000-8000-00000000ec09'],
  'with a cut-off only requests decided by then are returned'
);
select is(
  jsonb_array_length(public.rpc_export_corrections(
    '10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day', null, 3, now())),
  3, 'requests decided after the cut-off do not count against the cap'
);
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
    array[]::uuid[])$$,
  '22023', 'invalid_sites', 'an empty site list is refused like create_export does'
);

select pg_temp.login('00000000-0000-4000-8000-000000000ec1', '13 hours');
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day', null)$$,
  '42501', 'not_authorized', 'stale MFA reads nothing'
);
select pg_temp.login('00000000-0000-4000-8000-000000000ec2');
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
    array['20000000-0000-4000-8000-00000000eca1']::uuid[])$$,
  '42501', 'not_authorized', 'a manager without aal2 reads nothing'
);
select pg_temp.login('00000000-0000-4000-8000-000000000ec3', '1 minute');
select throws_ok(
  $$select public.rpc_export_corrections('10000000-0000-4000-8000-000000000eca', now() - interval '5 days', now() + interval '1 day',
    array['20000000-0000-4000-8000-00000000eca1']::uuid[])$$,
  '42501', 'not_authorized', 'an employee cannot read the history through this function'
);

-- create_export, v2 --------------------------------------------------------------------------------

select pg_temp.login('00000000-0000-4000-8000-000000000ec1', '1 minute');

insert into r select 'x1', public.rpc_create_export(
  '10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 1,
  pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null',
    jsonb_build_array(pg_temp.row2('40000000-0000-4000-8000-000000000ec3', '2026-09-01',
      '20000000-0000-4000-8000-00000000eca1', jsonb_build_array((select id::text from r where label = 'R1')))),
    jsonb_build_array(pg_temp.corr((select id::text from r where label = 'R1'), '40000000-0000-4000-8000-000000000ec3',
      'adjust', 'manager', 'approved',
      jsonb_build_array(jsonb_build_object(
        'original', pg_temp.ev('e0000000-0000-4000-8000-00000000ec32', 'clock_out', '20000000-0000-4000-8000-00000000eca1'),
        'new', pg_temp.ev((select id::text from public.clock_events where correction_id = (select id from r where label = 'R1')),
          'clock_out', '20000000-0000-4000-8000-00000000eca1')))))),
  decode(repeat('ab', 64), 'hex'), 'test-key');

select results_eq(
  $$select format_version, row_count from public.exports where id = (select id from r where label = 'x1')$$,
  $$values ('cloxa.export.v2'::text, 1)$$,
  'a v2 export with a verified correction history is stored as v2'
);
select is(
  (select metadata ->> 'correction_count' from public.audit_log
   where action = 'export.created' and entity_id = (select id from r where label = 'x1')),
  '1', 'the creation audit row counts the listed corrections'
);

insert into r select 'x_empty', public.rpc_create_export(
  '10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
  pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]', '[]'),
  decode(repeat('ab', 64), 'hex'), 'test-key');
select is(
  (select format_version from public.exports where id = (select id from r where label = 'x_empty')),
  'cloxa.export.v2', 'an empty history is still a v2 export'
);

select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content1('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', '{"corrections": []}'),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '22023', 'invalid_content', 'a v1 document may not carry a corrections section'
);
select lives_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content1('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', '{}'),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  'a v1 export is still accepted as before'
);
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    (pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]', '[]')::jsonb
      - 'corrections')::text,
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '22023', 'invalid_content', 'a v2 document must carry its corrections section'
);
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    replace(pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]', '[]'),
      'cloxa.export.v2', 'cloxa.export.v3'),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '22023', 'invalid_content', 'an unknown format version is refused'
);

-- A listed correction must be real, of this tenant, for a visible employee, and say what the row says.
select throws_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr('ffffffff-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000ec3', 'add', 'manager', 'approved', '[]'))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$),
  '42501', 'row_not_visible', 'a correction that does not exist is refused'
);
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr('c0000000-0000-4000-8000-00000000ec07', '40000000-0000-4000-8000-000000000ec7', 'add', 'manager', 'approved', '[]'))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '42501', 'row_not_visible', 'a correction of another organization is refused'
);
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr('c0000000-0000-4000-8000-00000000ec04', '40000000-0000-4000-8000-000000000ec3', 'add', 'manager', 'approved', '[]'))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '42501', 'row_not_visible', 'a correction listed under another employee than its own is refused'
);
select throws_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'add', 'manager', 'approved', '[]'))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$, (select id from r where label = 'R1')),
  '22023', 'invalid_content', 'kind, origin and decision must match the stored request'
);
select throws_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'adjust', 'manager', 'rejected', '[]'))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$, (select id from r where label = 'R1')),
  '22023', 'invalid_content', 'an approved request cannot be listed as rejected'
);
select throws_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'adjust', 'manager', 'approved',
        jsonb_build_array(jsonb_build_object('original',
          pg_temp.ev('e0000000-0000-4000-8000-00000000ec42', 'clock_out', '20000000-0000-4000-8000-00000000eca2'), 'new', null))))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$, (select id from r where label = 'R1')),
  '42501', 'row_not_visible', 'an event of another employee cannot be part of a correction'
);
select throws_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'adjust', 'manager', 'approved', '[]')
        || '{"email": "x@example.test"}'::jsonb)),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$, (select id from r where label = 'R1')),
  '22023', 'invalid_content', 'a correction with an unknown key (an e-mail, say) is refused'
);
select throws_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'adjust', 'manager', 'approved', '[]')
        || '{"requested_by": {"name": "x", "role": "owner", "email": "x@example.test"}}'::jsonb)),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$, (select id from r where label = 'R1')),
  '22023', 'invalid_content', 'an actor may carry a name and a role, nothing else'
);
select throws_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(
        pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'adjust', 'manager', 'approved', '[]'),
        pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'adjust', 'manager', 'approved', '[]'))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$, (select id from r where label = 'R1'), (select id from r where label = 'R1')),
  '22023', 'invalid_content', 'a correction is listed once'
);

-- Shifts may only point at listed corrections.
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 1,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null',
      jsonb_build_array(pg_temp.row2('40000000-0000-4000-8000-000000000ec3', '2026-09-01',
        '20000000-0000-4000-8000-00000000eca1', '["ffffffff-0000-4000-8000-000000000001"]'::jsonb)), '[]'),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '22023', 'invalid_content', 'a shift pointing at a correction that is not listed is refused'
);
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 1,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null',
      jsonb_build_array(pg_temp.row1('40000000-0000-4000-8000-000000000ec3', '2026-09-01',
        '20000000-0000-4000-8000-00000000eca1')), '[]'),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '22023', 'invalid_content', 'a v2 shift must carry correction_ids'
);
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 1,
    pg_temp.content1('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1',
      jsonb_build_object('rows', jsonb_build_array(pg_temp.row2('40000000-0000-4000-8000-000000000ec3', '2026-09-01',
        '20000000-0000-4000-8000-00000000eca1', '[]'::jsonb)))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '22023', 'invalid_content', 'a v1 shift may not carry correction_ids'
);

-- An agency export lists only that agency's workers' corrections.
select lives_ok(
  format($$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    (pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr(%L, '40000000-0000-4000-8000-000000000ec3', 'adjust', 'manager', 'approved', '[]')))::jsonb
      || '{"modules": ["interim"], "interim_agency": "Uitzend A"}'::jsonb)::text,
    decode(repeat('ab', 64), 'hex'), 'test-key', 'Uitzend A')$$, (select id from r where label = 'R1')),
  'an agency export may list a correction of that agency''s worker'
);
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30', null, 0,
    (pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1', 'null', '[]',
      jsonb_build_array(pg_temp.corr('c0000000-0000-4000-8000-00000000ec04', '40000000-0000-4000-8000-000000000ec4', 'add', 'manager', 'approved', '[]')))::jsonb
      || '{"modules": ["interim"], "interim_agency": "Uitzend A"}'::jsonb)::text,
    decode(repeat('ab', 64), 'hex'), 'test-key', 'Uitzend A')$$,
  '42501', 'row_not_visible', 'but not one of someone outside that agency'
);

-- Scope of a site-limited export ------------------------------------------------------------------

select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30',
    array['20000000-0000-4000-8000-00000000eca1']::uuid[], 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec1',
      '["20000000-0000-4000-8000-00000000eca1"]', '[]',
      jsonb_build_array(pg_temp.corr('c0000000-0000-4000-8000-00000000ec04', '40000000-0000-4000-8000-000000000ec4', 'add', 'manager', 'approved',
        jsonb_build_array(jsonb_build_object('original', null,
          'new', pg_temp.ev(null, 'break_start', '20000000-0000-4000-8000-00000000eca2')))))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '42501', 'row_not_visible', 'with a site list, a correction that touches none of those sites is refused'
);

select pg_temp.login('00000000-0000-4000-8000-000000000ec2', '1 minute');
select throws_ok(
  $$select public.rpc_create_export('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30',
    array['20000000-0000-4000-8000-00000000eca1']::uuid[], 0,
    pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec2',
      '["20000000-0000-4000-8000-00000000eca1"]', '[]',
      jsonb_build_array(pg_temp.corr('c0000000-0000-4000-8000-00000000ec04', '40000000-0000-4000-8000-000000000ec4', 'add', 'manager', 'approved',
        jsonb_build_array(jsonb_build_object('original', null,
          'new', pg_temp.ev(null, 'break_start', '20000000-0000-4000-8000-00000000eca1')))))),
    decode(repeat('ab', 64), 'hex'), 'test-key')$$,
  '42501', 'row_not_visible', 'a manager cannot list the correction of an employee they do not see'
);
insert into r select 'x_manager', public.rpc_create_export(
  '10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-30',
  array['20000000-0000-4000-8000-00000000eca1']::uuid[], 0,
  pg_temp.content2('10000000-0000-4000-8000-000000000eca', '00000000-0000-4000-8000-000000000ec2',
    '["20000000-0000-4000-8000-00000000eca1"]', '[]',
    jsonb_build_array(pg_temp.corr((select id::text from r where label = 'R3'), '40000000-0000-4000-8000-000000000ec3',
      'adjust', 'employee', 'rejected',
      jsonb_build_array(jsonb_build_object(
        'original', pg_temp.ev('e0000000-0000-4000-8000-00000000ec31', 'clock_in', '20000000-0000-4000-8000-00000000eca1'),
        'new', pg_temp.ev(null, 'clock_in', '20000000-0000-4000-8000-00000000eca1')))))),
  decode(repeat('ab', 64), 'hex'), 'test-key');
select is(
  (select format_version from public.exports where id = (select id from r where label = 'x_manager')),
  'cloxa.export.v2', 'a manager stores a v2 export for a managed site with a rejected, event-less new side (id null)'
);

-- Downloads of the two v2 files ---------------------------------------------------------------------------

create temporary table downloaded on commit drop as
select * from public.rpc_record_export_download(
  '10000000-0000-4000-8000-000000000eca', (select id from r where label = 'x_manager'), 'corrections_csv');
select is(
  (select format_version from downloaded), 'cloxa.export.v2', 'the corrections file of a v2 export can be downloaded'
);
select lives_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca', (select id from r where label = 'x_manager'), 'manifest')$$,
  'so can the manifest'
);
reset role;
select results_eq(
  $$select metadata ->> 'format' from public.audit_log
    where action = 'export.downloaded' and entity_id = (select id from r where label = 'x_manager') order by created_at$$,
  $$values ('corrections_csv'::text), ('manifest'::text)$$,
  'each download of the new files writes an audit row with its format'
);
set local role authenticated;

-- A manager cannot reach the two new files of an export wider than their sites.
select pg_temp.login('00000000-0000-4000-8000-000000000ec2', '1 minute');
select throws_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca', (select id from r where label = 'x1'), 'corrections_csv')$$,
  '42501', 'not_authorized', 'a manager cannot download the corrections file of a whole-organization export'
);
select throws_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca', (select id from r where label = 'x1'), 'manifest')$$,
  '42501', 'not_authorized', 'nor its manifest'
);
-- Stale MFA reaches neither file of an export in scope.
select pg_temp.login('00000000-0000-4000-8000-000000000ec2', '13 hours');
select throws_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca', (select id from r where label = 'x_manager'), 'corrections_csv')$$,
  '42501', 'not_authorized', 'stale MFA cannot download the corrections file'
);
select throws_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca', (select id from r where label = 'x_manager'), 'manifest')$$,
  '42501', 'not_authorized', 'stale MFA cannot download the manifest'
);

select pg_temp.login('00000000-0000-4000-8000-000000000ec1', '1 minute');
reset role;
insert into public.exports (organization_id, period_from, period_to, format_version, created_by, row_count,
  content_sha256, signature, signing_key_id, content)
values ('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-01', 'cloxa.export.v1',
  '00000000-0000-4000-8000-000000000ec1', 0, digest('{}', 'sha256'), decode(repeat('ab', 64), 'hex'), 'test-key', convert_to('{}', 'UTF8'));
set local role authenticated;
select pg_temp.login('00000000-0000-4000-8000-000000000ec1', '1 minute');
select throws_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca',
    (select id from public.exports where format_version = 'cloxa.export.v1' limit 1), 'corrections_csv')$$,
  '22023', 'invalid_format', 'a v1 export has no corrections file'
);
select throws_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca',
    (select id from public.exports where format_version = 'cloxa.export.v1' limit 1), 'manifest')$$,
  '22023', 'invalid_format', 'and no manifest'
);
select lives_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000eca',
    (select id from public.exports where format_version = 'cloxa.export.v1' limit 1), 'csv')$$,
  'a v1 export still downloads as csv'
);
select throws_ok(
  $$select * from public.rpc_record_export_download('10000000-0000-4000-8000-000000000ecb', (select id from r where label = 'x1'), 'corrections_csv')$$,
  '42501', 'not_authorized', 'the new formats do not weaken the organization binding of downloads'
);

reset role;
select throws_ok(
  $$insert into public.exports (organization_id, period_from, period_to, format_version, created_by, row_count,
    content_sha256, signature, signing_key_id, content)
    values ('10000000-0000-4000-8000-000000000eca', '2026-09-01', '2026-09-01', 'cloxa.export.v3',
    '00000000-0000-4000-8000-000000000ec1', 0, digest('{}', 'sha256'), decode(repeat('ab', 64), 'hex'), 'test-key', convert_to('{}', 'UTF8'))$$,
  '23514', null, 'only v1 and v2 are valid format versions'
);

select * from finish();
rollback;
