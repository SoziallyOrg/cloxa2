begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

select plan(27);

-- Fixtures (rolled back). Org A: clock events (one of them an old fact for a leaver
-- that retention will anonymise) and audit rows. Org B: its own rows. Org C: nothing.
insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000340a', 'Integrity Org A'),
  ('10000000-0000-4000-8000-00000000340b', 'Integrity Org B'),
  ('10000000-0000-4000-8000-00000000340c', 'Integrity Org C');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000034a1', '10000000-0000-4000-8000-00000000340a', 'Site A'),
  ('20000000-0000-4000-8000-0000000034b1', '10000000-0000-4000-8000-00000000340b', 'Site B');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-0000000034e1', '10000000-0000-4000-8000-00000000340a', null, 'Integrity active'),
  ('40000000-0000-4000-8000-0000000034e2', '10000000-0000-4000-8000-00000000340a', null, 'Integrity leaver'),
  ('40000000-0000-4000-8000-0000000034e3', '10000000-0000-4000-8000-00000000340b', null, 'Integrity B');

update public.employees
set active = false, left_at = (current_date - interval '6 years')::date
where id = '40000000-0000-4000-8000-0000000034e2';

-- Hashes come from the append trigger. The last A event is the leaver's old fact.
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
select fact.org::uuid, fact.site::uuid, fact.employee::uuid, fact.type, fact.at, fact.source,
  '00000000-0000-4000-8000-0000000034f1', gen_random_uuid()
from (values
  (1, '10000000-0000-4000-8000-00000000340a', '20000000-0000-4000-8000-0000000034a1', '40000000-0000-4000-8000-0000000034e1', 'clock_in', now(), 'app'),
  (2, '10000000-0000-4000-8000-00000000340a', '20000000-0000-4000-8000-0000000034a1', '40000000-0000-4000-8000-0000000034e1', 'break_start', now(), 'app'),
  (3, '10000000-0000-4000-8000-00000000340a', '20000000-0000-4000-8000-0000000034a1', '40000000-0000-4000-8000-0000000034e1', 'break_end', now(), 'app'),
  (4, '10000000-0000-4000-8000-00000000340a', '20000000-0000-4000-8000-0000000034a1', '40000000-0000-4000-8000-0000000034e2', 'clock_in', now() - interval '6 years 1 month', 'correction'),
  (5, '10000000-0000-4000-8000-00000000340b', '20000000-0000-4000-8000-0000000034b1', '40000000-0000-4000-8000-0000000034e3', 'clock_in', now(), 'app'),
  (6, '10000000-0000-4000-8000-00000000340b', '20000000-0000-4000-8000-0000000034b1', '40000000-0000-4000-8000-0000000034e3', 'clock_out', now(), 'app')
) as fact (n, org, site, employee, type, at, source)
order by fact.n;

do $$
begin
  perform private.write_audit('10000000-0000-4000-8000-00000000340a', 'test.first', 'organization', null, '{"n": 1}');
  perform private.write_audit('10000000-0000-4000-8000-00000000340a', 'test.second', 'organization', null, '{"n": 2}');
  perform private.write_audit('10000000-0000-4000-8000-00000000340b', 'test.first', 'organization', null, '{"n": 1}');
  perform private.write_audit('10000000-0000-4000-8000-00000000340b', 'test.second', 'organization', null, '{"n": 2, "a": [1, 2]}');
end;
$$;

-- Grants, RLS and schedule --------------------------------------------------------------------

select ok(
  (select relrowsecurity from pg_catalog.pg_class where oid = 'private.integrity_checks'::regclass),
  'RLS is enabled on integrity_checks'
);
select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated', 'service_role']) as api (role)
    where has_table_privilege(api.role, 'private.integrity_checks', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  ),
  'no API role has any privilege on integrity_checks'
);
select ok(
  not exists (
    select 1
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role)
    where has_function_privilege(api.role, 'private.run_integrity_check()', 'EXECUTE')
  ),
  'no API role can run the integrity check'
);
select ok(
  to_regclass('cron.job') is null
  or exists (
    select 1 from cron.job
    where jobname = 'cloxa-integrity' and schedule = '0 5 * * *'
      and command = 'select private.integrity_report()'
  ) and exists (
    select 1 from cron.job
    where jobname = 'cloxa-integrity-step' and schedule = '*/2 3-4 * * *'
      and command = 'select private.integrity_step()'
  ),
  'when pg_cron is present, the integrity check runs in steps every night, with its verdict at 05:00 UTC'
);

set local role authenticated;
select throws_ok($$select * from private.integrity_checks$$, '42501', null, 'authenticated cannot read integrity_checks');
select throws_ok($$select private.run_integrity_check()$$, '42501', null, 'authenticated cannot run the integrity check');
reset role;

set local role anon;
select throws_ok($$select * from private.integrity_checks$$, '42501', null, 'anon cannot read integrity_checks');
select throws_ok($$select private.run_integrity_check()$$, '42501', null, 'anon cannot run the integrity check');
reset role;

-- A clean run ---------------------------------------------------------------------------------

create temporary table before_run on commit drop as
select
  (select pg_catalog.count(*) from public.audit_log) as audit_rows,
  (select pg_catalog.count(*) from public.clock_events) as clock_rows;

select matches(
  private.run_integrity_check(),
  '^integrity_ok: [0-9]+ chains verified$',
  'intact chains: the check returns the ok marker'
);

select is(
  (select length from private.integrity_checks
   where organization_id = '10000000-0000-4000-8000-00000000340a' and chain = 'clock_events'),
  4::bigint,
  'the clock chain length of org A is recorded'
);
select is(
  (select length from private.integrity_checks
   where organization_id = '10000000-0000-4000-8000-00000000340a' and chain = 'audit_log'),
  (select pg_catalog.count(*) from public.audit_log where organization_id = '10000000-0000-4000-8000-00000000340a'),
  'the audit chain length of org A is recorded'
);
select is(
  (select check_row.head_hash from private.integrity_checks as check_row
   where check_row.organization_id = '10000000-0000-4000-8000-00000000340b' and check_row.chain = 'audit_log'),
  (select head.head_hash from private.hash_chain_heads as head
   where head.organization_id = '10000000-0000-4000-8000-00000000340b' and head.chain = 'audit_log'),
  'the recorded head hash is the chain head'
);
select ok(
  (select length = 0 and head_hash is null from private.integrity_checks
   where organization_id = '10000000-0000-4000-8000-00000000340c' and chain = 'clock_events'),
  'an organization without rows is recorded with length 0 and no head'
);
select is(
  (select pg_catalog.count(*) from public.audit_log) + (select pg_catalog.count(*) from public.clock_events),
  (select audit_rows + clock_rows from before_run),
  'the check writes nothing to audit_log or clock_events'
);

do $$ begin perform private.run_integrity_check(); end; $$;
select is(
  (select pg_catalog.count(*) from private.integrity_checks
   where organization_id = '10000000-0000-4000-8000-00000000340a' and chain = 'clock_events'),
  2::bigint,
  'every green run adds one row per organization and chain'
);

-- Retention never trips the check ------------------------------------------------------------

do $$ begin perform private.run_retention(); end; $$;
select isnt(
  (select anonymised_at from public.employees where id = '40000000-0000-4000-8000-0000000034e2'),
  null,
  'retention anonymised the leaver whose old fact sits in the chain'
);
select matches(
  private.run_integrity_check(),
  '^integrity_ok: [0-9]+ chains verified$',
  'the check is still green after a retention run (the chain only grew)'
);
select ok(
  private.verify_clock_chain('10000000-0000-4000-8000-00000000340a') is null
    and private.verify_audit_chain('10000000-0000-4000-8000-00000000340a') is null,
  'both chains of org A still verify after retention'
);

-- Tampering (superuser, triggers off) is caught ----------------------------------------------

create temporary table checks_before on commit drop as
select pg_catalog.count(*) as n from private.integrity_checks;

set local session_replication_role = replica;
update public.audit_log set metadata = '{"n": 99}'
where id = (
  select log.id from public.audit_log as log
  where log.organization_id = '10000000-0000-4000-8000-00000000340b'
  order by log.created_at limit 1
);
set local session_replication_role = origin;

select throws_ok(
  $$select private.run_integrity_check()$$,
  'XX001',
  'integrity check failed: audit_log of organization 10000000-0000-4000-8000-00000000340b breaks at '
    || (select log.id::text from public.audit_log as log
        where log.organization_id = '10000000-0000-4000-8000-00000000340b'
        order by log.created_at limit 1),
  'a changed audit row makes the check raise, naming organization and row'
);
select is(
  (select pg_catalog.count(*) from private.integrity_checks),
  (select n from checks_before),
  'a failing run is rolled back: integrity_checks only holds green runs'
);

set local session_replication_role = replica;
update public.audit_log set metadata = '{"n": 1}'
where id = (
  select log.id from public.audit_log as log
  where log.organization_id = '10000000-0000-4000-8000-00000000340b'
  order by log.created_at limit 1
);
set local session_replication_role = origin;

select matches(
  private.run_integrity_check(),
  '^integrity_ok: [0-9]+ chains verified$',
  'the restored chain is green again'
);

-- Remove the last event of org A and rewrite the recorded head to match: the chain
-- verifies on its own, only the shorter row count against the last green run shows it.
create temporary table tail_a on commit drop as
select event.id, event.prev_hash
from public.clock_events as event
where event.organization_id = '10000000-0000-4000-8000-00000000340a'
  and not exists (
    select 1 from public.clock_events as later
    where later.organization_id = '10000000-0000-4000-8000-00000000340a'
      and later.prev_hash = event.hash
  );

set local session_replication_role = replica;
delete from public.clock_events where id = (select id from tail_a);
update private.hash_chain_heads as head
set head_id = prior.id, head_hash = prior.hash, length = head.length - 1
from public.clock_events as prior, tail_a
where head.organization_id = '10000000-0000-4000-8000-00000000340a'
  and head.chain = 'clock_events'
  and prior.organization_id = '10000000-0000-4000-8000-00000000340a'
  and prior.hash = tail_a.prev_hash;
set local session_replication_role = origin;

select is(
  private.verify_clock_chain('10000000-0000-4000-8000-00000000340a'),
  null::uuid,
  'a removed tail with a rewritten head passes the chain verification itself'
);
select throws_ok(
  $$select private.run_integrity_check()$$,
  'XX001',
  'integrity check failed: clock_events of organization 10000000-0000-4000-8000-00000000340a shrank from 4 to 3 rows',
  'a chain that got shorter since the last green run makes the check raise'
);

-- Rewritten history: every link is consistent again and the count did not drop, but the
-- head the last green run saw is gone. Org B's last event is changed and re-hashed, and
-- the recorded head follows. (Org A still fails with its shrinkage above, hence LIKE.)
create temporary table tail_b on commit drop as
select event.id
from public.clock_events as event
where event.organization_id = '10000000-0000-4000-8000-00000000340b'
  and not exists (
    select 1 from public.clock_events as later
    where later.organization_id = '10000000-0000-4000-8000-00000000340b'
      and later.prev_hash = event.hash
  );

set local session_replication_role = replica;
update public.clock_events set type = 'break_start' where id = (select id from tail_b);
update public.clock_events as event
set hash = private.chain_hash(event.prev_hash, private.clock_event_canonical(event))
where event.id = (select id from tail_b);
update private.hash_chain_heads as head
set head_hash = event.hash
from public.clock_events as event
where event.id = (select id from tail_b)
  and head.organization_id = event.organization_id
  and head.chain = 'clock_events';
set local session_replication_role = origin;

select is(
  private.verify_clock_chain('10000000-0000-4000-8000-00000000340b'),
  null::uuid,
  'a re-hashed last event with a matching head passes the chain verification itself'
);
select throws_like(
  $$select private.run_integrity_check()$$,
  '%clock_events of organization 10000000-0000-4000-8000-00000000340b was rewritten%',
  'a rewritten history of the same length makes the check raise'
);

-- The same, with the chain grown since: the append continues from the rewritten head.
insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
values ('10000000-0000-4000-8000-00000000340b', '20000000-0000-4000-8000-0000000034b1',
  '40000000-0000-4000-8000-0000000034e3', 'clock_in', now(), 'app',
  '00000000-0000-4000-8000-0000000034f1', gen_random_uuid());

select is(
  private.verify_clock_chain('10000000-0000-4000-8000-00000000340b'),
  null::uuid,
  'the grown chain on top of the rewritten history verifies by itself'
);
select throws_like(
  $$select private.run_integrity_check()$$,
  '%clock_events of organization 10000000-0000-4000-8000-00000000340b was rewritten%',
  'a rewritten history that has grown since still makes the check raise'
);

select * from finish();
rollback;
