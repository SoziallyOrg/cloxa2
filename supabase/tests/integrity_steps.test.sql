begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

create temporary table rounds (label text primary key, since timestamptz) on commit drop;

-- One whole check, in steps of p_rows rows each. Returns how many steps it took.
create function pg_temp.check_all(p_label text, p_rows integer default 1000)
returns integer
language plpgsql
as $$
declare
  v_since timestamptz := clock_timestamp();
  v_steps integer := 0;
begin
  insert into rounds values (p_label, v_since);
  loop
    v_steps := v_steps + 1;
    exit when private.integrity_step(v_since, interval '0 seconds', p_rows) = 0 or v_steps >= 100000;
  end loop;
  return v_steps;
end;
$$;

create function pg_temp.verdict(p_label text) returns text language sql as $$
  select private.integrity_report((select since from rounds where label = p_label));
$$;

select plan(22);

-- Fixtures (rolled back). Org A: four events, two log rows. Org B: two events, two log rows.
insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000000520a', 'Steps Org A'),
  ('10000000-0000-4000-8000-00000000520b', 'Steps Org B');

insert into public.sites (id, organization_id, name) values
  ('20000000-0000-4000-8000-0000000052a1', '10000000-0000-4000-8000-00000000520a', 'Site A'),
  ('20000000-0000-4000-8000-0000000052b1', '10000000-0000-4000-8000-00000000520b', 'Site B');

insert into public.employees (id, organization_id, user_id, display_name) values
  ('40000000-0000-4000-8000-0000000052e1', '10000000-0000-4000-8000-00000000520a', null, 'Steps A'),
  ('40000000-0000-4000-8000-0000000052e2', '10000000-0000-4000-8000-00000000520b', null, 'Steps B');

insert into public.clock_events (organization_id, site_id, employee_id, type, occurred_at, source, actor_user_id, idempotency_key)
select fact.org::uuid, fact.site::uuid, fact.employee::uuid, fact.type, now(), 'app',
  '00000000-0000-4000-8000-0000000052f1', gen_random_uuid()
from (values
  (1, '10000000-0000-4000-8000-00000000520a', '20000000-0000-4000-8000-0000000052a1', '40000000-0000-4000-8000-0000000052e1', 'clock_in'),
  (2, '10000000-0000-4000-8000-00000000520a', '20000000-0000-4000-8000-0000000052a1', '40000000-0000-4000-8000-0000000052e1', 'break_start'),
  (3, '10000000-0000-4000-8000-00000000520a', '20000000-0000-4000-8000-0000000052a1', '40000000-0000-4000-8000-0000000052e1', 'break_end'),
  (4, '10000000-0000-4000-8000-00000000520a', '20000000-0000-4000-8000-0000000052a1', '40000000-0000-4000-8000-0000000052e1', 'clock_out'),
  (5, '10000000-0000-4000-8000-00000000520b', '20000000-0000-4000-8000-0000000052b1', '40000000-0000-4000-8000-0000000052e2', 'clock_in'),
  (6, '10000000-0000-4000-8000-00000000520b', '20000000-0000-4000-8000-0000000052b1', '40000000-0000-4000-8000-0000000052e2', 'clock_out')
) as fact (n, org, site, employee, type)
order by fact.n;

do $$
begin
  perform private.write_audit('10000000-0000-4000-8000-00000000520a', 'test.first', 'organization', null, '{"n": 1}');
  perform private.write_audit('10000000-0000-4000-8000-00000000520a', 'test.second', 'organization', null, '{"n": 2}');
  perform private.write_audit('10000000-0000-4000-8000-00000000520b', 'test.first', 'organization', null, '{"n": 1}');
  perform private.write_audit('10000000-0000-4000-8000-00000000520b', 'test.second', 'organization', null, '{"n": 2}');
end;
$$;

create temporary table first_b on commit drop as
select log.id from public.audit_log as log
where log.organization_id = '10000000-0000-4000-8000-00000000520b' and log.action = 'test.first';

-- Grants ------------------------------------------------------------------------------------------

select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated', 'service_role']) as api (role)
    where has_table_privilege(api.role, 'private.integrity_walks', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  ),
  'no API role has any privilege on integrity_walks'
);
select ok(
  not exists (
    select 1
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role),
      unnest(array[
        'private.walk_chain(uuid, text, bytea, bigint, integer)',
        'private.integrity_baseline_problem(uuid, text, bigint, bytea)',
        'private.integrity_pending(timestamptz)',
        'private.integrity_step(timestamptz, interval, integer)',
        'private.integrity_report(timestamptz)'
      ]) as fn (signature)
    where has_function_privilege(api.role, fn.signature, 'EXECUTE')
  ),
  'no API role can run any part of the check'
);

-- A clean check, one row at a time ------------------------------------------------------------------

create temporary table before_check on commit drop as
select (select count(*) from public.audit_log) as audit_rows, (select count(*) from public.clock_events) as clock_rows;

insert into rounds values ('begun', clock_timestamp());
select throws_like(
  $$select pg_temp.verdict('begun')$$, 'integrity check failed: % chains were not checked',
  'without a step nothing counts as checked'
);
select cmp_ok(
  private.integrity_step((select since from rounds where label = 'begun'), interval '0 seconds', 1), '>', 0,
  'a step that ran out of time says how many chains are left'
);
select is(
  (select array_agg(visited) from private.integrity_walks
   where started_at >= (select since from rounds where label = 'begun') and finished_at is null),
  array[1::bigint],
  'and remembers how far it came'
);
select throws_like(
  $$select pg_temp.verdict('begun')$$, 'integrity check failed: % chains were not checked',
  'a check that is under way is not green'
);

select cmp_ok(
  pg_temp.check_all('clean', 1), '>',
  (select (audit_rows + clock_rows)::integer from before_check),
  'steps of one row: every row takes one, and the end of a chain another'
);
select matches(pg_temp.verdict('clean'), '^integrity_ok: [0-9]+ chains verified$', 'intact chains: the ok marker');
select results_eq(
  $$select organization_id, chain, visited, problem from private.integrity_walks
    where organization_id in ('10000000-0000-4000-8000-00000000520a', '10000000-0000-4000-8000-00000000520b')
    order by organization_id, chain$$,
  $$values
    ('10000000-0000-4000-8000-00000000520a'::uuid, 'audit_log'::text, 2::bigint, null::text),
    ('10000000-0000-4000-8000-00000000520a', 'clock_events', 4, null),
    ('10000000-0000-4000-8000-00000000520b', 'audit_log', 2, null),
    ('10000000-0000-4000-8000-00000000520b', 'clock_events', 2, null)$$,
  'every row of every chain was visited once'
);
select results_eq(
  $$select chain, length, head_hash from private.integrity_checks
    where organization_id = '10000000-0000-4000-8000-00000000520a' order by chain$$,
  $$select chain, length, head_hash from private.hash_chain_heads
    where organization_id = '10000000-0000-4000-8000-00000000520a' order by chain$$,
  'a green chain leaves one baseline row: its length and head'
);
select is(
  private.integrity_step((select since from rounds where label = 'clean')), 0,
  'a step with nothing left does nothing'
);
select ok(
  (select count(*) = 2 from private.integrity_checks where organization_id = '10000000-0000-4000-8000-00000000520a')
    and (select count(*) from public.audit_log) = (select audit_rows from before_check)
    and (select count(*) from public.clock_events) = (select clock_rows from before_check),
  'and nothing at all is written to the chains'
);

-- A changed row, also one an unfinished walk already passed -----------------------------------------

insert into rounds values ('half', clock_timestamp());
do $$
declare
  v_left integer;
begin
  -- Until the walk of B's log has verified the row that is changed next.
  loop
    v_left := private.integrity_step((select since from rounds where label = 'half'), interval '0 seconds', 1);
    exit when v_left = 0 or exists (
      select 1 from private.integrity_walks
      where organization_id = '10000000-0000-4000-8000-00000000520b' and chain = 'audit_log'
        and finished_at is null and visited = 1
        and started_at >= (select since from rounds where label = 'half')
    );
  end loop;
end;
$$;
select is(
  (select visited from private.integrity_walks
   where organization_id = '10000000-0000-4000-8000-00000000520b' and chain = 'audit_log' and finished_at is null),
  1::bigint, 'half way through the log of B'
);

set local session_replication_role = replica;
update public.audit_log set metadata = '{"n": 99}' where id = (select id from first_b);
set local session_replication_role = origin;

select is(pg_temp.check_all('changed') > 0, true, 'a newer check runs to its end');
select throws_ok(
  $$select pg_temp.verdict('changed')$$,
  'XX001',
  'integrity check failed: audit_log of organization 10000000-0000-4000-8000-00000000520b breaks at '
    || (select id from first_b),
  'it does not take over the older walk, so it finds the changed row'
);
select results_eq(
  $$select organization_id, count(*) from private.integrity_checks
    where chain = 'audit_log' and checked_at >= (select since from rounds where label = 'changed')
      and organization_id in ('10000000-0000-4000-8000-00000000520a', '10000000-0000-4000-8000-00000000520b')
    group by organization_id$$,
  $$values ('10000000-0000-4000-8000-00000000520a'::uuid, 1::bigint)$$,
  'the broken chain leaves no baseline, and does not undo the work on the others'
);

set local session_replication_role = replica;
update public.audit_log set metadata = '{"n": 1}' where id = (select id from first_b);
set local session_replication_role = origin;
do $$ begin perform pg_temp.check_all('restored'); end; $$;
select matches(pg_temp.verdict('restored'), '^integrity_ok: [0-9]+ chains verified$', 'the restored chain is green again');

-- Rows gone without the head knowing, then with the head rewritten to match ----------------------------

create temporary table tail_a on commit drop as
select event.* from public.clock_events as event
join private.hash_chain_heads as head on head.head_id = event.id and head.chain = 'clock_events'
where head.organization_id = '10000000-0000-4000-8000-00000000520a';

set local session_replication_role = replica;
delete from public.clock_events where id = (select id from tail_a);
set local session_replication_role = origin;
do $$ begin perform pg_temp.check_all('tail'); end; $$;
select throws_ok(
  $$select pg_temp.verdict('tail')$$,
  'XX001',
  'integrity check failed: clock_events of organization 10000000-0000-4000-8000-00000000520a breaks at '
    || (select id from tail_a)
    || '; clock_events of organization 10000000-0000-4000-8000-00000000520a shrank from 4 to 3 rows',
  'a removed last row breaks at the recorded head, and the chain is shorter'
);

set local session_replication_role = replica;
update private.hash_chain_heads as head
set head_id = prior.id, head_hash = prior.hash, length = head.length - 1
from public.clock_events as prior, tail_a
where head.organization_id = '10000000-0000-4000-8000-00000000520a'
  and head.chain = 'clock_events'
  and prior.organization_id = '10000000-0000-4000-8000-00000000520a'
  and prior.hash = tail_a.prev_hash;
set local session_replication_role = origin;
do $$ begin perform pg_temp.check_all('shorter'); end; $$;
select throws_ok(
  $$select pg_temp.verdict('shorter')$$,
  'XX001',
  'integrity check failed: clock_events of organization 10000000-0000-4000-8000-00000000520a shrank from 4 to 3 rows',
  'with a rewritten head only the length gives it away'
);

-- A row gone from the middle -----------------------------------------------------------------------

create temporary table middle_a on commit drop as
select event.id, later.id as next_id
from public.clock_events as event
join public.clock_events as later
  on later.organization_id = event.organization_id and later.prev_hash = event.hash
where event.organization_id = '10000000-0000-4000-8000-00000000520a' and event.type = 'break_start';

set local session_replication_role = replica;
delete from public.clock_events where id = (select id from middle_a);
set local session_replication_role = origin;
do $$ begin perform pg_temp.check_all('gap'); end; $$;
select throws_like(
  $$select pg_temp.verdict('gap')$$,
  '%clock_events of organization 10000000-0000-4000-8000-00000000520a breaks at ' || (select next_id from middle_a) || '%',
  'a gap is reported at the row after it'
);
select is(
  (select problem like '%breaks at ' || private.verify_clock_chain(organization_id)::text || '%'
   from private.integrity_walks
   where organization_id = '10000000-0000-4000-8000-00000000520a' and chain = 'clock_events'),
  true, 'the same row private.verify_clock_chain names'
);

-- Rewritten history of the same length -----------------------------------------------------------------

set local session_replication_role = replica;
update public.clock_events set type = 'break_start'
where id = (select head_id from private.hash_chain_heads
  where organization_id = '10000000-0000-4000-8000-00000000520b' and chain = 'clock_events');
update public.clock_events as event
set hash = private.chain_hash(event.prev_hash, private.clock_event_canonical(event))
where event.organization_id = '10000000-0000-4000-8000-00000000520b' and event.type = 'break_start';
update private.hash_chain_heads as head
set head_hash = event.hash
from public.clock_events as event
where event.id = head.head_id
  and head.organization_id = '10000000-0000-4000-8000-00000000520b' and head.chain = 'clock_events';
set local session_replication_role = origin;
do $$ begin perform pg_temp.check_all('rewritten'); end; $$;
select throws_like(
  $$select pg_temp.verdict('rewritten')$$,
  '%clock_events of organization 10000000-0000-4000-8000-00000000520b was rewritten%',
  'a rewritten chain that verifies by itself is caught by the last green head'
);

select * from finish();
rollback;
