-- Nightly hash-chain verification (ADR 017).
--
-- Until now a chain was only verified when an owner pressed the button or an
-- operator ran supabase/snippets/verify_all_chains.sql. This adds a job that
-- walks both chains of every organization each night and fails loudly:
--
--   1. private.integrity_checks: what each green run saw (rows and head hash
--      per organization and chain). Nobody but the owner role can read it.
--   2. private.run_integrity_check(): verifies, compares the row count with
--      the previous green run (a chain that got SHORTER means rows were
--      removed, even when the head was rewritten to match), checks that the
--      previous green head is still part of the chain (a rewritten history
--      of the same or a longer length loses it) and raises at the end when
--      anything is wrong. A raise rolls the run back, so this table
--      only ever holds green runs: the baseline never moves down, and a break
--      or shrinkage keeps failing every night until it is dealt with. The
--      cause is in the error text, which pg_cron stores in
--      cron.job_run_details (return_message, status = 'failed').
--   3. pg_cron job 'cloxa-integrity' at 02:30 UTC, after retention (01:15).
--
-- It calls private.verify_clock_chain and private.verify_audit_chain directly,
-- not private.verify_chains, because that one appends an audit row: this job
-- must not write to any organization's audit_log (and so never extends the
-- chains it is checking). Retention (run_retention / anonymise_employee) never
-- updates or deletes chained rows (it changes employees, requests, PINs,
-- invitations and exports only), so a normal retention run cannot trip this.

-- 1. History ----------------------------------------------------------------------------------

create table private.integrity_checks (
  id bigint generated always as identity primary key,
  checked_at timestamptz not null default clock_timestamp(),
  -- No foreign key: an operator may delete an organization by hand and this
  -- history must not block that. Ids only, no personal data.
  organization_id uuid not null,
  chain text not null,
  -- Rows in the chain table at check time (not the recorded head length: a
  -- rewritten head must not hide a removed tail).
  length bigint not null,
  -- Recorded head of the chain; null while the chain has no rows.
  head_hash bytea,
  constraint integrity_checks_chain_check check (chain in ('audit_log', 'clock_events')),
  constraint integrity_checks_length_check check (length >= 0),
  constraint integrity_checks_head_hash_check check (head_hash is null or octet_length(head_hash) = 32)
);

comment on table private.integrity_checks is
  'Rows and head hash per organization and chain at each GREEN run of private.run_integrity_check (a failing run rolls back). Baseline for shrinkage detection. Granted to no role.';

create index integrity_checks_org_chain_idx
  on private.integrity_checks (organization_id, chain, id desc);

alter table private.integrity_checks enable row level security;
revoke all on table private.integrity_checks from public, anon, authenticated, service_role;
revoke all on sequence private.integrity_checks_id_seq from public, anon, authenticated, service_role;

-- 2. The check --------------------------------------------------------------------------------

create function private.run_integrity_check()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org record;
  v_chain text;
  v_broken uuid;
  v_length bigint;
  v_head_hash bytea;
  v_previous bigint;
  v_previous_head bytea;
  v_found boolean;
  v_checked integer := 0;
  v_problems text[] := array[]::text[];
begin
  for v_org in
    select organization.id
    from public.organizations as organization
    order by organization.id
  loop
    foreach v_chain in array array['clock_events', 'audit_log']
    loop
      -- One statement, so the verification, the row count and the head come
      -- from the same snapshot (verify_* are STABLE and rely on that; a row
      -- appended mid-run must not look like a missing one).
      if v_chain = 'clock_events' then
        select
          private.verify_clock_chain(v_org.id),
          (select pg_catalog.count(*) from public.clock_events as event where event.organization_id = v_org.id),
          (select head.head_hash from private.hash_chain_heads as head
            where head.organization_id = v_org.id and head.chain = 'clock_events')
        into v_broken, v_length, v_head_hash;
      else
        select
          private.verify_audit_chain(v_org.id),
          (select pg_catalog.count(*) from public.audit_log as log where log.organization_id = v_org.id),
          (select head.head_hash from private.hash_chain_heads as head
            where head.organization_id = v_org.id and head.chain = 'audit_log')
        into v_broken, v_length, v_head_hash;
      end if;

      v_checked := v_checked + 1;

      if v_broken is not null then
        v_problems := pg_catalog.array_append(
          v_problems,
          pg_catalog.format('%s of organization %s breaks at %s', v_chain, v_org.id, v_broken)
        );
      end if;

      select previous.length, previous.head_hash
      into v_previous, v_previous_head
      from private.integrity_checks as previous
      where previous.organization_id = v_org.id
        and previous.chain = v_chain
      order by previous.id desc
      limit 1;

      if v_previous is not null and v_length < v_previous then
        v_problems := pg_catalog.array_append(
          v_problems,
          pg_catalog.format(
            '%s of organization %s shrank from %s to %s rows',
            v_chain, v_org.id, v_previous, v_length
          )
        );
      elsif v_previous_head is not null and v_head_hash is distinct from v_previous_head then
        -- The chain only grows, so the previous head is still the head or
        -- the predecessor of some row (the unique (organization_id,
        -- prev_hash) index makes this a lookup). Otherwise history was
        -- rewritten, whatever its length is now.
        if v_chain = 'clock_events' then
          select exists (
            select 1 from public.clock_events as event
            where event.organization_id = v_org.id and event.prev_hash = v_previous_head
          ) into v_found;
        else
          select exists (
            select 1 from public.audit_log as log
            where log.organization_id = v_org.id and log.prev_hash = v_previous_head
          ) into v_found;
        end if;

        if not v_found then
          v_problems := pg_catalog.array_append(
            v_problems,
            pg_catalog.format(
              '%s of organization %s was rewritten (the previous head is gone)',
              v_chain, v_org.id
            )
          );
        end if;
      end if;

      insert into private.integrity_checks (organization_id, chain, length, head_hash)
      values (v_org.id, v_chain, v_length, v_head_hash);
    end loop;
  end loop;

  if pg_catalog.cardinality(v_problems) > 0 then
    -- Ids and counts only: no names, no hours, no hashes. Rolls the run back
    -- on purpose (see the header); pg_cron records this text.
    raise exception using
      errcode = 'XX001',
      message = pg_catalog.format(
        'integrity check failed: %s',
        pg_catalog.array_to_string(v_problems, '; ')
      );
  end if;

  -- The marker is what the deploy workflow looks for.
  return pg_catalog.format('integrity_ok: %s chains verified', v_checked);
end;
$$;

comment on function private.run_integrity_check() is
  'Nightly pg_cron job and post-migration deploy check: verifies both hash chains of every organization, compares row count and head with the previous green run, writes no audit_log rows, raises on any break, shrinkage or rewrite. Granted to no role.';

revoke all on function private.run_integrity_check() from public, anon, authenticated, service_role;

-- 3. Schedule ---------------------------------------------------------------------------------

-- pg_cron runs in UTC: 02:30 UTC is 03:30 in Brussels in winter and 04:30 in
-- summer, after the retention job (01:15 UTC). The job runs as the migration
-- owner (postgres), which owns private.run_integrity_check. Same guard as the
-- other jobs: where pg_cron is unavailable the migration still applies and the
-- deploy-time check still works. cron.schedule with an existing name updates
-- that job, so re-running is safe.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: private.run_integrity_check() is not scheduled';
    return;
  end if;

  begin
    create extension if not exists pg_cron with schema pg_catalog;
    execute $job$
      select cron.schedule('cloxa-integrity', '30 2 * * *', 'select private.run_integrity_check()')
    $job$;
  exception when others then
    raise notice 'pg_cron could not be enabled (%): private.run_integrity_check() is not scheduled', sqlerrm;
  end;
end;
$$;
