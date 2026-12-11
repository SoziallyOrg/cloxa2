-- P37 part 2: delete everything one year after closing (ADR 018).
--
-- Owner decision (2026-12-11): names go 30 days after closing (20261211013700), and one year
-- after closing everything else is deleted automatically. This job runs nightly and only
-- touches organizations that were anonymised first.
--
-- WHAT STAYS. One row in public.organizations as a tombstone: id, closed_at, anonymised_at and
-- the new purged_at. The name, the operator label (closed_by) and the settings are reset;
-- nothing else of the organization is left in any table (checked, see the end of
-- private.purge_organization). One counts-only row in private.purge_log (operator only, no
-- PII, no grants) records that the purge happened, because the organization's own audit log
-- is gone by then.
--
-- THE BYPASS. A separate table private.purge_bypass (same pattern as
-- private.anonymisation_bypass: a row for the organization with xact_id = pg_current_xact_id(),
-- inserted and deleted by private.purge_organization in its own transaction, no grants, no
-- session setting). It opens exactly one thing: DELETE of rows of that organization, in the
-- append-only triggers (reject_mutation, exports_reject_mutation) and in the P36 closed-
-- organization guard, plus the update of the organization row into its tombstone. An UPDATE
-- of a chained row, a delete of another organization's row, and every statement outside
-- that transaction stay refused. The anonymise bypass does NOT open any of this.
--
-- Lock order: advisory 1012 (per organization), then the organization row (NO KEY UPDATE),
-- then plain deletes. No 1001/1002/1003 locks are taken: nothing appends to a closed
-- organization, and the delete triggers do not use them.
--   1012  purge vs. integrity check, per organization. private.purge_organization takes it
--         (blocking) before anything else; private.run_integrity_check takes it with the
--         try variant for anonymised, not yet purged organizations only, holds it to the end
--         of its transaction, and skips an organization whose purge is running (or finished:
--         it re-reads purged_at after the lock). So the check never sees a half-deleted
--         chain (a false tamper alarm) and never leaves integrity_checks rows behind.
--
-- FAILURES ARE VISIBLE. The nightly jobs only WARN (the audit row of a failing organization
-- is in a log nobody can open). private.run_integrity_check, which is monitored and raises,
-- also reports every organization still waiting for anonymising or purging more than 3 days
-- after it was due (ids only).

-- 1. Tombstone ---------------------------------------------------------------------------------

alter table public.organizations add column purged_at timestamptz;

alter table public.organizations alter column name drop not null;

alter table public.organizations drop constraint organizations_closed_check;
alter table public.organizations
  add constraint organizations_closed_check check (
    (purged_at is not null and closed_by is null)
    or (
      (closed_at is null) = (closed_by is null)
      and (closed_by is null or char_length(btrim(closed_by)) between 1 and 100)
    )
  );

-- A purged organization has no name; every other one has one (organizations_name_check keeps
-- the length and blank rules: a check passes on null).
alter table public.organizations
  add constraint organizations_purged_check check (
    (purged_at is null and name is not null)
    or (purged_at is not null and name is null and closed_at is not null and anonymised_at is not null)
  );

comment on column public.organizations.purged_at is
  'Set by private.purge_organization (nightly job) one year after closing: all data of the organization is deleted and this row stays as a tombstone (id and dates only). Never unset.';

create index organizations_purge_idx on public.organizations (closed_at)
  where anonymised_at is not null and purged_at is null;

create function private.closed_purge_at(p_closed_at timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select ((p_closed_at at time zone 'UTC') + interval '1 year') at time zone 'UTC';
$$;

comment on function private.closed_purge_at(timestamptz) is
  'When everything of a closed organization is deleted: one year after closing, counted in UTC.';

create function private.closed_organizations_past_purge(p_now timestamptz default pg_catalog.clock_timestamp())
returns table (organization_id uuid, closed_at timestamptz, purge_due_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select organization.id, organization.closed_at, private.closed_purge_at(organization.closed_at)
  from public.organizations as organization
  where organization.anonymised_at is not null
    and organization.purged_at is null
    and private.closed_purge_at(organization.closed_at) <= p_now
  order by organization.closed_at, organization.id;
$$;

comment on function private.closed_organizations_past_purge(timestamptz) is
  'Anonymised organizations whose one-year period after closing is over and that are not purged yet: the work list of private.run_org_purge.';

-- 2. Bypass and the places it opens -------------------------------------------------------------------

create table private.purge_bypass (
  organization_id uuid primary key,
  xact_id xid8 not null
);

comment on table private.purge_bypass is
  'One row per organization, only while private.purge_organization runs, in its own transaction. Lets DELETEs of that organization through the append-only triggers and the closed-organization guard. Granted to no role.';

alter table private.purge_bypass enable row level security;
revoke all on table private.purge_bypass from public, anon, authenticated, service_role;

create table private.purge_log (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  purged_at timestamptz not null default pg_catalog.clock_timestamp(),
  -- Counts per table only.
  counts jsonb not null
);

comment on table private.purge_log is
  'Operator-only record of each purge: organization id, time and row counts per table. No personal data. Granted to no role.';

alter table private.purge_log enable row level security;
revoke all on table private.purge_log from public, anon, authenticated, service_role;
revoke all on sequence private.purge_log_id_seq from public, anon, authenticated, service_role;

create function private.purging_now(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.purge_bypass as bypass
    where bypass.organization_id = p_organization_id
      and bypass.xact_id = pg_catalog.pg_current_xact_id()
  );
$$;

comment on function private.purging_now(uuid) is
  'True only inside the transaction in which private.purge_organization is working on this organization.';

-- Body from 20260928120200_audit_log.sql. The only change: a DELETE of a row of an organization
-- that private.purge_organization is purging in this very transaction. Used by audit_log,
-- clock_events, schedules, correction_requests (delete), invitations (delete); the TRUNCATE
-- triggers share it and stay refused (no OLD row there).
create or replace function private.reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if private.purging_now(old.organization_id) then
      return old;
    end if;
  end if;

  raise exception using
    errcode = '55000',
    message = pg_catalog.format('%s is append-only', tg_table_name);
end;
$$;

-- Body from 20260929100000_exports_hardening.sql, plus the same exception.
create or replace function private.exports_reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
    and coalesce(pg_catalog.current_setting('cloxa.purging_exports', true), '') = 'on'
  then
    return old;
  end if;

  if tg_op = 'DELETE' then
    if private.purging_now(old.organization_id) then
      return old;
    end if;
  end if;

  raise exception using
    errcode = '55000',
    message = pg_catalog.format('%s is append-only', tg_table_name);
end;
$$;

-- Bodies from 20261211013700_anonymise_organization.sql. The only change: DELETEs (and for the
-- organization row, the update into the tombstone) pass while private.purging_now says so.
create or replace function private.refuse_write_when_org_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    if private.organization_closed(old.organization_id)
      and not private.anonymising_now(old.organization_id)
      and not (tg_op = 'DELETE' and private.purging_now(old.organization_id))
    then
      raise exception using errcode = '55000', message = 'organization_closed';
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if private.organization_closed(new.organization_id)
      and not private.anonymising_now(new.organization_id)
    then
      raise exception using errcode = '55000', message = 'organization_closed';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function private.refuse_organization_change_when_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
    and old.closed_at is not null
    and not private.anonymising_now(old.id)
    and not private.purging_now(old.id)
  then
    raise exception using errcode = '55000', message = 'organization_closed';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function private.reject_mutation() is
  'Before-row/statement trigger of the append-only tables: refuses UPDATE, DELETE and TRUNCATE, except the DELETE of a row of an organization that private.purge_organization is purging in this transaction (private.purging_now).';
comment on function private.exports_reject_mutation() is
  'Before-row trigger of exports: refuses UPDATE and DELETE, except the retention purge flag (private.purge_org_exports) and the DELETE of a row of an organization that private.purge_organization is purging in this transaction.';
comment on function private.refuse_write_when_org_closed() is
  'Before-row guard: refuses any write for a closed organization (55000 organization_closed), except inside the transaction in which private.anonymise_organization works on it (any write) or private.purge_organization purges it (DELETE only).';
comment on function private.refuse_organization_change_when_closed() is
  'Before-row guard on organizations: a closed organization row is read-only, except for the anonymise job (names) and the purge (tombstone) in their own transactions. Closing itself (closed_at null -> set) passes.';

-- 3. The purge ------------------------------------------------------------------------------------------

create function private.purge_organization(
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

comment on function private.purge_organization(uuid, timestamptz) is
  'Deletes everything of an anonymised organization one year after closing and leaves a tombstone row (see the migration header). Idempotent. p_now exists for tests; the nightly job passes the clock. Granted to no role.';

-- 4. The nightly job ------------------------------------------------------------------------------------

create function private.run_org_purge(p_now timestamptz default pg_catalog.clock_timestamp())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org record;
  v_done integer := 0;
  v_failed integer := 0;
begin
  for v_org in
    select due.organization_id
    from private.closed_organizations_past_purge(p_now) as due
    -- Organizations that failed before go last, so one broken organization cannot starve the rest.
    order by (
        select pg_catalog.max(log.created_at)
        from public.audit_log as log
        where log.organization_id = due.organization_id
          and log.action = 'organization.purge_failed'
      ) nulls first,
      due.closed_at, due.organization_id
    limit 10
  loop
    begin
      perform private.purge_organization(v_org.organization_id, p_now);
      v_done := v_done + 1;
    exception when others then
      v_failed := v_failed + 1;
      -- The SQLSTATE only: messages can quote row values.
      raise warning 'run_org_purge: organization % failed (SQLSTATE %)', v_org.organization_id, sqlstate;
      begin
        perform private.write_audit(
          v_org.organization_id,
          'organization.purge_failed',
          'organization',
          v_org.organization_id,
          pg_catalog.jsonb_build_object('errors', 1)
        );
      exception when others then
        raise warning 'run_org_purge: could not audit the failure for organization %', v_org.organization_id;
      end;
    end;
  end loop;

  return pg_catalog.jsonb_build_object('organizations_purged', v_done, 'organizations_failed', v_failed);
end;
$$;

comment on function private.run_org_purge(timestamptz) is
  'Nightly job (pg_cron): deletes anonymised organizations one year after closing, at most ten per run. Granted to no role.';

-- 5. The integrity check: tombstones, a running purge, overdue jobs --------------------------------------

-- Body from 20261211003400_integrity_checks.sql. Changes: purged organizations are left out
-- (nothing to verify, no baseline rows for a tombstone); an organization whose purge is running
-- is skipped (lock 1012, see the header); organizations whose anonymising or purge is more than
-- 3 days overdue are reported as problems (ids only).
create or replace function private.run_integrity_check()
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
  v_late record;
begin
  for v_org in
    select organization.id, organization.anonymised_at
    from public.organizations as organization
    where organization.purged_at is null
    order by organization.id
  loop
    -- Only an anonymised organization can be purged. Its purge holds lock 1012: skip it while
    -- that runs, and skip it when the purge finished after the list above was read.
    if v_org.anonymised_at is not null then
      if not pg_catalog.pg_try_advisory_xact_lock(1012, pg_catalog.hashtext(v_org.id::text)) then
        continue;
      end if;
      if exists (
        select 1 from public.organizations as organization
        where organization.id = v_org.id and organization.purged_at is not null
      ) then
        continue;
      end if;
    end if;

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

  -- The nightly anonymise and purge jobs only warn when an organization fails. A job that has not
  -- done its work 3 days after the due date is a problem for the operator: ids only, no names.
  for v_late in
    select late.organization_id
    from private.closed_organizations_past_grace(pg_catalog.clock_timestamp() - interval '3 days') as late
    order by late.organization_id
  loop
    v_problems := pg_catalog.array_append(
      v_problems,
      pg_catalog.format('organization %s is still not anonymised 3 days after it was due', v_late.organization_id)
    );
  end loop;

  for v_late in
    select late.organization_id
    from private.closed_organizations_past_purge(pg_catalog.clock_timestamp() - interval '3 days') as late
    order by late.organization_id
  loop
    v_problems := pg_catalog.array_append(
      v_problems,
      pg_catalog.format('organization %s is still not purged 3 days after it was due', v_late.organization_id)
    );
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
  'Nightly pg_cron job and post-migration deploy check: verifies both hash chains of every organization (purged ones excluded, one being purged skipped), compares row count and head with the previous green run, reports organizations whose anonymising or purge is more than 3 days overdue, writes no audit_log rows, raises on any problem. Granted to no role.';

-- 6. Operator status --------------------------------------------------------------------------------------

drop function public.rpc_admin_organization_status(uuid);

create function public.rpc_admin_organization_status(p_org uuid)
returns table (
  organization_id uuid,
  name text,
  state text,
  closed_at timestamptz,
  grace_ends_at timestamptz,
  anonymised_at timestamptz,
  purge_at timestamptz,
  purged_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    organization.id,
    organization.name,
    case
      when organization.purged_at is not null then 'purged'
      when organization.anonymised_at is not null then 'anonymised'
      when organization.closed_at is not null then 'closed'
      else 'open'
    end,
    organization.closed_at,
    case when organization.closed_at is not null then private.closed_grace_ends_at(organization.closed_at) end,
    organization.anonymised_at,
    case when organization.closed_at is not null then private.closed_purge_at(organization.closed_at) end,
    organization.purged_at
  from public.organizations as organization
  where organization.id = p_org;
$$;

comment on function public.rpc_admin_organization_status(uuid) is
  'service_role only: open, closed, anonymised or purged, with the dates (the name is gone once purged). No row for an unknown id.';

-- Grants -------------------------------------------------------------------------------------------------

revoke all on function public.rpc_admin_organization_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.rpc_admin_organization_status(uuid) to service_role;

revoke all on function private.closed_purge_at(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.closed_organizations_past_purge(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.purging_now(uuid) from public, anon, authenticated, service_role;
revoke all on function private.purge_organization(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.run_org_purge(timestamptz) from public, anon, authenticated, service_role;

-- 7. Schedule -------------------------------------------------------------------------------------------------

-- pg_cron runs in UTC: 02:00 UTC, after the anonymise job (01:45) and before the integrity check
-- (02:30). Same guard as the other jobs; cron.schedule with an existing name updates that job.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: private.run_org_purge() is not scheduled';
    return;
  end if;

  begin
    create extension if not exists pg_cron with schema pg_catalog;
    execute $job$
      select cron.schedule('cloxa-purge-closed', '0 2 * * *', 'select private.run_org_purge()')
    $job$;
  exception when others then
    raise notice 'pg_cron could not be enabled (%): private.run_org_purge() is not scheduled', sqlerrm;
  end;
end;
$$;
