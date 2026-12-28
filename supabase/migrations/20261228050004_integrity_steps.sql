-- The hash-chain check in steps (amends ADR 017).
--
-- private.run_integrity_check() verifies every chain of every organization in ONE statement. The
-- database stops a statement after 2 minutes, so from about a million rows over all customers the
-- nightly check and the deploy would fail for that reason alone. The same check now runs in short
-- statements, each its own transaction:
--
--   private.integrity_step(since, budget)  walks on where the last step stopped, for about a
--       minute, one chain of one organization after the other, and returns how many chains are
--       left. It never raises for a broken chain: that would undo the work on the others.
--   private.integrity_report(since)        raises when a chain broke, shrank or was rewritten, or
--       was not checked at all since that moment; else it returns the same ok marker as before.
--
-- Nothing is checked less: every chain is still walked from its first row to its last, every time.
-- A walk only remembers the hash it has reached (private.integrity_walks). The end of a walk
-- (row count, removed tail, recorded head, previous green run) is one snapshot, as before. Like
-- before, a row changed after the walk passed it shows in the next walk, a day later.
--
-- A walk that started before "since" does not count and starts again: the deploy passes the moment
-- after its migrations, so it always verifies what the migrations left behind.
--
-- private.run_integrity_check() stays for use by hand and for a deploy of the previous release.
--
-- Lock: 1013 (global, new): one step at a time; a second one returns at once. It is the first lock
-- of the transaction, then 1012 per anonymised organization, both only tried, never waited for.
-- Reads clock_events, audit_log and hash_chain_heads, never writes them.

-- 1. Where each walk is -----------------------------------------------------------------------

create table private.integrity_walks (
  -- No foreign key, like integrity_checks. Ids only, no personal data.
  organization_id uuid not null,
  chain text not null,
  started_at timestamptz not null,
  -- The last row that verified, and how many did.
  last_hash bytea not null,
  visited bigint not null,
  -- Null while the walk is under way.
  finished_at timestamptz,
  -- What is wrong, or null. Ids and counts only.
  problem text,
  primary key (organization_id, chain),
  constraint integrity_walks_chain_check check (chain in ('audit_log', 'clock_events')),
  constraint integrity_walks_last_hash_check check (octet_length(last_hash) = 32),
  constraint integrity_walks_visited_check check (visited >= 0),
  constraint integrity_walks_problem_check check (problem is null or finished_at is not null)
);

comment on table private.integrity_walks is
  'The latest verification of each hash chain: how far it is, and what it found (private.integrity_step). Granted to no role.';

alter table private.integrity_walks enable row level security;
revoke all on table private.integrity_walks from public, anon, authenticated, service_role;

-- 2. One stretch of one chain -------------------------------------------------------------------

-- Verifies at most p_rows rows after the row with hash p_from. The same checks as
-- private.verify_clock_chain and private.verify_audit_chain, which it must keep matching. STABLE:
-- everything it reads comes from the snapshot of the calling statement, so a row appended
-- meanwhile never looks like a missing one. o_length and o_head_hash are set at the end only.
create function private.walk_chain(
  p_organization_id uuid,
  p_chain text,
  p_from bytea,
  p_visited bigint,
  p_rows integer,
  out o_hash bytea,
  out o_visited bigint,
  out o_done boolean,
  out o_broken uuid,
  out o_length bigint,
  out o_head_hash bytea
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_hash bytea;
  v_expected bytea;
  v_head private.hash_chain_heads;
begin
  o_hash := p_from;
  o_visited := p_visited;
  o_done := false;

  while o_visited - p_visited < p_rows loop
    if p_chain = 'clock_events' then
      select event.id, event.hash, private.chain_hash(event.prev_hash, private.clock_event_canonical(event))
      into v_id, v_hash, v_expected
      from public.clock_events as event
      where event.organization_id = p_organization_id
        and event.prev_hash = o_hash;
    else
      select log.id, log.hash, private.chain_hash(log.prev_hash, private.audit_log_canonical(log))
      into v_id, v_hash, v_expected
      from public.audit_log as log
      where log.organization_id = p_organization_id
        and log.prev_hash = o_hash;
    end if;

    if not found then
      o_done := true;
      exit;
    end if;

    if v_hash is distinct from v_expected then
      o_broken := v_id;
      return;
    end if;

    o_hash := v_hash;
    o_visited := o_visited + 1;
  end loop;

  if not o_done then
    return;
  end if;

  select head.*
  into v_head
  from private.hash_chain_heads as head
  where head.organization_id = p_organization_id
    and head.chain = p_chain;
  o_head_hash := v_head.head_hash;

  if p_chain = 'clock_events' then
    select pg_catalog.count(*)
    into o_length
    from public.clock_events as event
    where event.organization_id = p_organization_id;
  else
    select pg_catalog.count(*)
    into o_length
    from public.audit_log as log
    where log.organization_id = p_organization_id;
  end if;

  if o_visited = o_length then
    if v_head.head_id is not null and (v_head.head_hash <> o_hash or v_head.length <> o_length) then
      o_broken := v_head.head_id;
    end if;
    return;
  end if;

  -- Rows the walk did not reach, or that are gone: the first one without a predecessor, else the
  -- first row there is.
  if p_chain = 'clock_events' then
    select event.id
    into o_broken
    from public.clock_events as event
    where event.organization_id = p_organization_id
      and event.prev_hash <> private.chain_genesis()
      and not exists (
        select 1
        from public.clock_events as predecessor
        where predecessor.organization_id = p_organization_id
          and predecessor.hash = event.prev_hash
      )
    order by event.server_at, event.id
    limit 1;

    if o_broken is null then
      select event.id
      into o_broken
      from public.clock_events as event
      where event.organization_id = p_organization_id
      order by event.server_at, event.id
      limit 1;
    end if;
  else
    select log.id
    into o_broken
    from public.audit_log as log
    where log.organization_id = p_organization_id
      and log.prev_hash <> private.chain_genesis()
      and not exists (
        select 1
        from public.audit_log as predecessor
        where predecessor.organization_id = p_organization_id
          and predecessor.hash = log.prev_hash
      )
    order by log.created_at, log.id
    limit 1;

    if o_broken is null then
      select log.id
      into o_broken
      from public.audit_log as log
      where log.organization_id = p_organization_id
      order by log.created_at, log.id
      limit 1;
    end if;
  end if;

  -- Every row vanished between two steps: still never "intact".
  o_broken := coalesce(o_broken, v_head.head_id, '00000000-0000-0000-0000-000000000000'::uuid);
end;
$$;

comment on function private.walk_chain(uuid, text, bytea, bigint, integer) is
  'Verifies the next rows of a hash chain, from a hash already reached. Helper of private.integrity_step.';

-- 3. Against the previous green run -------------------------------------------------------------

-- The two comparisons of private.run_integrity_check: a shorter chain, or one that lost the head
-- the last green run saw. Null when the chain only grew.
create function private.integrity_baseline_problem(
  p_organization_id uuid,
  p_chain text,
  p_length bigint,
  p_head_hash bytea
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_previous private.integrity_checks;
  v_found boolean;
begin
  select previous.*
  into v_previous
  from private.integrity_checks as previous
  where previous.organization_id = p_organization_id
    and previous.chain = p_chain
  order by previous.id desc
  limit 1;

  if v_previous.id is null then
    return null;
  end if;

  if p_length < v_previous.length then
    return pg_catalog.format(
      '%s of organization %s shrank from %s to %s rows',
      p_chain, p_organization_id, v_previous.length, p_length
    );
  end if;

  if v_previous.head_hash is null or p_head_hash is not distinct from v_previous.head_hash then
    return null;
  end if;

  -- The chain only grows, so the previous head is now the predecessor of some row (a lookup in the
  -- unique (organization_id, prev_hash) index).
  if p_chain = 'clock_events' then
    select exists (
      select 1 from public.clock_events as event
      where event.organization_id = p_organization_id and event.prev_hash = v_previous.head_hash
    ) into v_found;
  else
    select exists (
      select 1 from public.audit_log as log
      where log.organization_id = p_organization_id and log.prev_hash = v_previous.head_hash
    ) into v_found;
  end if;

  if v_found then
    return null;
  end if;

  return pg_catalog.format(
    '%s of organization %s was rewritten (the previous head is gone)',
    p_chain, p_organization_id
  );
end;
$$;

comment on function private.integrity_baseline_problem(uuid, text, bigint, bytea) is
  'What changed for the worse since the last green check of a chain, or null. Helper of private.integrity_step.';

-- 4. What is left -------------------------------------------------------------------------------

-- Chains without a finished walk that started at or after p_since, with how far that walk is. An
-- organization made later than p_since waits for the next round.
create function private.integrity_pending(p_since timestamptz)
returns table (organization_id uuid, chain text, started_at timestamptz, last_hash bytea, visited bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select organization.id, chains.name, walk.started_at, walk.last_hash, walk.visited
  from public.organizations as organization
  cross join (values ('clock_events'), ('audit_log')) as chains (name)
  left join private.integrity_walks as walk
    on walk.organization_id = organization.id
   and walk.chain = chains.name
   and walk.started_at >= p_since
  where organization.purged_at is null
    and organization.created_at < p_since
    and walk.finished_at is null;
$$;

comment on function private.integrity_pending(timestamptz) is
  'Chains not fully verified since p_since. Helper of private.integrity_step and private.integrity_report.';

-- 5. A step --------------------------------------------------------------------------------------

create function private.integrity_step(
  p_since timestamptz default pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC'),
  p_budget interval default interval '60 seconds',
  p_rows integer default 1000
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_deadline timestamptz := pg_catalog.clock_timestamp() + p_budget;
  v_item record;
  v_walk record;
  v_started timestamptz;
  v_hash bytea;
  v_visited bigint;
  v_problem text;
begin
  if p_since is null or p_budget is null or p_rows is null or p_rows < 1 then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  if pg_catalog.pg_try_advisory_xact_lock(1013, 0) then
    -- The walk under way first.
    for v_item in
      select pending.*, organization.anonymised_at
      from private.integrity_pending(p_since) as pending
      join public.organizations as organization on organization.id = pending.organization_id
      order by pending.started_at nulls last, pending.organization_id, pending.chain
    loop
      -- Only an anonymised organization can be purged. Its purge holds lock 1012: skip it while
      -- that runs, and skip it when the purge finished after the list above was read.
      if v_item.anonymised_at is not null then
        if not pg_catalog.pg_try_advisory_xact_lock(1012, pg_catalog.hashtext(v_item.organization_id::text)) then
          continue;
        end if;
        if exists (
          select 1 from public.organizations as organization
          where organization.id = v_item.organization_id and organization.purged_at is not null
        ) then
          continue;
        end if;
      end if;

      v_started := coalesce(v_item.started_at, pg_catalog.clock_timestamp());
      v_hash := coalesce(v_item.last_hash, private.chain_genesis());
      v_visited := coalesce(v_item.visited, 0);

      -- At least one stretch, so every step gets further, whatever the budget.
      loop
        select walked.*
        into v_walk
        from private.walk_chain(v_item.organization_id, v_item.chain, v_hash, v_visited, p_rows) as walked;

        v_hash := v_walk.o_hash;
        v_visited := v_walk.o_visited;
        exit when v_walk.o_done
          or v_walk.o_broken is not null
          or pg_catalog.clock_timestamp() >= v_deadline;
      end loop;

      v_problem := null;
      if v_walk.o_broken is not null then
        v_problem := pg_catalog.format(
          '%s of organization %s breaks at %s', v_item.chain, v_item.organization_id, v_walk.o_broken
        );
      end if;
      if v_walk.o_done then
        v_problem := nullif(
          pg_catalog.concat_ws(
            '; ',
            v_problem,
            private.integrity_baseline_problem(
              v_item.organization_id, v_item.chain, v_walk.o_length, v_walk.o_head_hash
            )
          ),
          ''
        );
      end if;

      insert into private.integrity_walks as walk (
        organization_id, chain, started_at, last_hash, visited, finished_at, problem
      )
      values (
        v_item.organization_id,
        v_item.chain,
        v_started,
        v_hash,
        v_visited,
        case when v_walk.o_done or v_problem is not null then pg_catalog.clock_timestamp() end,
        v_problem
      )
      on conflict (organization_id, chain) do update
        set started_at = excluded.started_at,
            last_hash = excluded.last_hash,
            visited = excluded.visited,
            finished_at = excluded.finished_at,
            problem = excluded.problem;

      -- The baseline for the next check: green chains only.
      if v_walk.o_done and v_problem is null then
        insert into private.integrity_checks (organization_id, chain, length, head_hash)
        values (v_item.organization_id, v_item.chain, v_walk.o_length, v_walk.o_head_hash);
      end if;

      exit when pg_catalog.clock_timestamp() >= v_deadline;
    end loop;
  end if;

  return (select pg_catalog.count(*)::integer from private.integrity_pending(p_since));
end;
$$;

comment on function private.integrity_step(timestamptz, interval, integer) is
  'Verifies hash chains for about p_budget, from where the last step stopped, and returns how many are left since p_since. Keeps what it finds for private.integrity_report. Writes no audit_log rows. Granted to no role.';

-- 6. The verdict --------------------------------------------------------------------------------

create function private.integrity_report(
  p_since timestamptz default pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC')
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_problems text[];
  v_pending bigint;
  v_checked bigint;
begin
  -- A chain that broke, and the jobs that warn only: an organization not anonymised or purged 3
  -- days after it was due (as in private.run_integrity_check). Ids and counts, no names.
  select coalesce(pg_catalog.array_agg(found.problem order by found.position, found.problem), '{}')
  into v_problems
  from (
    select 1 as position, walk.problem
    from private.integrity_walks as walk
    where walk.started_at >= p_since
      and walk.problem is not null
    union all
    select 2, pg_catalog.format(
      'organization %s is still not anonymised 3 days after it was due', late.organization_id
    )
    from private.closed_organizations_past_grace(pg_catalog.clock_timestamp() - interval '3 days') as late
    union all
    select 3, pg_catalog.format(
      'organization %s is still not purged 3 days after it was due', late.organization_id
    )
    from private.closed_organizations_past_purge(pg_catalog.clock_timestamp() - interval '3 days') as late
  ) as found;

  select pg_catalog.count(*)
  into v_pending
  from private.integrity_pending(p_since);

  if v_pending > 0 then
    v_problems := pg_catalog.array_append(
      v_problems, pg_catalog.format('%s chains were not checked', v_pending)
    );
  end if;

  if pg_catalog.cardinality(v_problems) > 0 then
    raise exception using
      errcode = 'XX001',
      message = pg_catalog.format(
        'integrity check failed: %s', pg_catalog.array_to_string(v_problems, '; ')
      );
  end if;

  select pg_catalog.count(*)
  into v_checked
  from private.integrity_walks as walk
  where walk.started_at >= p_since
    and walk.finished_at is not null;

  -- The marker is what the deploy workflow looks for.
  return pg_catalog.format('integrity_ok: %s chains verified', v_checked);
end;
$$;

comment on function private.integrity_report(timestamptz) is
  'Raises on any broken, shorter, rewritten or unchecked hash chain since p_since (found by private.integrity_step), else returns the ok marker. Nightly pg_cron job and deploy check. Granted to no role.';

revoke all on function private.walk_chain(uuid, text, bytea, bigint, integer)
  from public, anon, authenticated, service_role;
revoke all on function private.integrity_baseline_problem(uuid, text, bigint, bytea)
  from public, anon, authenticated, service_role;
revoke all on function private.integrity_pending(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.integrity_step(timestamptz, interval, integer)
  from public, anon, authenticated, service_role;
revoke all on function private.integrity_report(timestamptz) from public, anon, authenticated, service_role;

-- 7. A purge also removes the walk ----------------------------------------------------------------

-- Body: 20261211013701_purge_closed_organization.sql, one delete added (its safety net refuses a purge that
-- leaves a row in any table with an organization_id).

create or replace function private.purge_organization(
  p_organization_id uuid,
  p_now timestamptz default pg_catalog.clock_timestamp()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organization public.organizations;
  v_counts jsonb := '{}'::jsonb;
  v_count integer;
  v_count_more integer;
  v_left record;
begin
  if p_organization_id is null or p_now is null then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- Serialises with the integrity check (see the header); first, before the row lock.
  perform pg_catalog.pg_advisory_xact_lock(1012, pg_catalog.hashtext(p_organization_id::text));

  -- NO KEY UPDATE, like closing and anonymising.
  select organization.*
  into v_organization
  from public.organizations as organization
  where organization.id = p_organization_id
  for no key update;

  if not found then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  -- Safe to run again: the tombstone stays, a second run changes nothing.
  if v_organization.purged_at is not null then
    return pg_catalog.jsonb_build_object('already_purged', true);
  end if;

  if v_organization.anonymised_at is null then
    raise exception using errcode = '55000', message = 'not_anonymised';
  end if;

  if private.closed_purge_at(v_organization.closed_at) > p_now then
    raise exception using errcode = '55000', message = 'retention_not_over';
  end if;

  insert into private.purge_bypass (organization_id, xact_id)
  values (p_organization_id, pg_catalog.pg_current_xact_id())
  on conflict (organization_id) do update set xact_id = excluded.xact_id;

  -- Children first. Counts are per table, never contents.
  delete from private.kiosk_pairing_codes as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('kiosk_pairing_codes', v_count);

  delete from public.employee_pins as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('employee_pins', v_count);

  delete from public.employee_module_data as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('employee_module_data', v_count);

  delete from public.org_modules as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('org_modules', v_count);

  delete from public.site_assignments as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('site_assignments', v_count);

  delete from public.invitations as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('invitations', v_count);

  -- Events that supersede others go first (the self-reference is restrictive), then the rest;
  -- they refer to correction requests, which come after.
  -- chain-guard: allow whole-org purge 1 year after closing (owner decision 2026-12-11, ADR 018), one org, xid-bound purge bypass
  delete from public.clock_events as t
  where t.organization_id = p_organization_id and t.supersedes_event_id is not null;
  get diagnostics v_count = row_count;
  -- chain-guard: allow whole-org purge 1 year after closing (owner decision 2026-12-11, ADR 018), one org, xid-bound purge bypass
  delete from public.clock_events as t where t.organization_id = p_organization_id;
  get diagnostics v_count_more = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('clock_events', v_count + v_count_more);

  delete from public.correction_requests as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('correction_requests', v_count);

  delete from public.schedules as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('schedules', v_count);

  delete from public.exports as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('exports', v_count);

  delete from public.kiosk_devices as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('kiosk_devices', v_count);

  -- chain-guard: allow whole-org purge 1 year after closing (owner decision 2026-12-11, ADR 018), one org, xid-bound purge bypass
  delete from public.audit_log as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('audit_log', v_count);

  delete from public.employees as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('employees', v_count);

  delete from public.memberships as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('memberships', v_count);

  delete from public.sites as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('sites', v_count);

  -- chain-guard: allow whole-org purge 1 year after closing (owner decision 2026-12-11, ADR 018), one org, xid-bound purge bypass
  delete from private.hash_chain_heads as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('hash_chain_heads', v_count);

  delete from private.integrity_checks as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('integrity_checks', v_count);

  delete from private.integrity_walks as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('integrity_walks', v_count);

  delete from private.pilot_requests as t where t.organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || pg_catalog.jsonb_build_object('pilot_requests', v_count);

  -- Safety net for tables added later: any table in public or private with an organization_id
  -- column (other than the ones this job owns) must be empty for this organization now, or the
  -- purge fails and rolls back, and the nightly failure line tells the operator to extend it.
  for v_left in
    select cls.oid::regclass::text as table_name
    from pg_catalog.pg_attribute as att
    join pg_catalog.pg_class as cls on cls.oid = att.attrelid
    join pg_catalog.pg_namespace as ns on ns.oid = cls.relnamespace
    where att.attname = 'organization_id'
      and not att.attisdropped
      and cls.relkind in ('r', 'p')
      and ns.nspname in ('public', 'private')
      and cls.oid <> 'public.organizations'::regclass
      and cls.oid not in (
        'private.anonymisation_bypass'::regclass,
        'private.purge_bypass'::regclass,
        'private.purge_log'::regclass
      )
  loop
    execute pg_catalog.format('select pg_catalog.count(*) from %s where organization_id = $1', v_left.table_name)
      into v_count
      using p_organization_id;
    if v_count > 0 then
      raise exception using errcode = '55000', message = 'purge_incomplete';
    end if;
  end loop;

  -- The tombstone: id, closed_at, anonymised_at, purged_at. Settings and time zone go back to
  -- their defaults (they are not nullable).
  update public.organizations as organization
  set name = null,
      closed_by = null,
      settings = '{"location_capture": "off", "retention_years": 5}'::jsonb,
      timezone = 'Europe/Brussels',
      purged_at = pg_catalog.clock_timestamp()
  where organization.id = p_organization_id;

  delete from private.anonymisation_bypass as bypass
  where bypass.organization_id = p_organization_id;

  insert into private.purge_log (organization_id, counts)
  values (p_organization_id, v_counts);

  delete from private.purge_bypass as bypass
  where bypass.organization_id = p_organization_id;

  return pg_catalog.jsonb_build_object('already_purged', false) || v_counts;
end;
$$;

-- 8. Schedule -------------------------------------------------------------------------------------

-- UTC. A step every two minutes from 03:00 to 04:58, after retention (01:15), anonymising (01:45)
-- and purging (02:00); a step with nothing left is one small query. The verdict at 05:00 keeps the
-- name of the old job, so whoever watches 'cloxa-integrity' in cron.job_run_details still does.
-- Same guard as the other jobs.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: the integrity check is not scheduled';
    return;
  end if;

  begin
    create extension if not exists pg_cron with schema pg_catalog;
    execute $job$
      select cron.schedule('cloxa-integrity-step', '*/2 3-4 * * *', 'select private.integrity_step()'),
             cron.schedule('cloxa-integrity', '0 5 * * *', 'select private.integrity_report()')
    $job$;
  exception when others then
    raise notice 'pg_cron could not be enabled (%): the integrity check is not scheduled', sqlerrm;
  end;
end;
$$;
