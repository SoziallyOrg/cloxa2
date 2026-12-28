-- Alarms for the nightly jobs (docs/deploy.md section 9).
--
-- /healthz never touches the database, and nobody hears when a pg_cron job stops: a paused
-- project, a job that was never scheduled (every migration turns that into a notice) or an
-- organization that fails inside a job (caught there, so the job itself still succeeds).
--
--   1. private.scheduled_jobs(): the one list of jobs that must run, with how old the last
--      good run may be. A new job is added here, in the migration that schedules it.
--   2. private.check_jobs_scheduled(): raises when one is missing or switched off. For the
--      deploy workflow and `migrate --check`, like private.run_integrity_check().
--   3. private.jobs_succeeded(): did each job succeed recently, for every organization?
--   4. public.rpc_health(): the same as one yes or no, for the public route /healthz/diep. It
--      answers without a login, so it never says which job or how many.

-- 1. The list -----------------------------------------------------------------------------------

create function private.scheduled_jobs()
returns table (jobname text, max_age interval, failure_action text)
language sql
immutable
security definer
set search_path = ''
as $$
  -- Daily jobs get two hours of slack, the hourly one two missed runs. failure_action: the
  -- audit row a job leaves when one organization fails and the others go on.
  values
    ('cloxa-anonymise-closed', interval '26 hours', 'organization.anonymise_failed'),
    ('cloxa-integrity', interval '26 hours', null),
    ('cloxa-integrity-step', interval '26 hours', null),
    ('cloxa-purge-attempts', interval '3 hours', null),
    ('cloxa-purge-closed', interval '26 hours', 'organization.purge_failed'),
    ('cloxa-retention', interval '26 hours', 'organization.retention_failed');
$$;

comment on function private.scheduled_jobs() is
  'The pg_cron jobs that must exist, the maximum age of their last good run, and the audit action of a failure for one organization. Granted to no role.';

-- 2. Are they scheduled? --------------------------------------------------------------------------

create function private.check_jobs_scheduled()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_missing text;
  v_expected bigint;
begin
  select pg_catalog.count(*) into v_expected from private.scheduled_jobs();

  if pg_catalog.to_regclass('cron.job') is null then
    select pg_catalog.string_agg(expected.jobname, ', ' order by expected.jobname)
    into v_missing
    from private.scheduled_jobs() as expected;
  else
    select pg_catalog.string_agg(expected.jobname, ', ' order by expected.jobname)
    into v_missing
    from private.scheduled_jobs() as expected
    where not exists (
      select 1 from cron.job as job
      where job.jobname = expected.jobname and job.active
    );
  end if;

  if v_missing is not null then
    raise exception using errcode = '55000', message = 'jobs_missing: ' || v_missing;
  end if;

  -- The marker is what the deploy workflow looks for.
  return pg_catalog.format('jobs_ok: %s jobs scheduled', v_expected);
end;
$$;

comment on function private.check_jobs_scheduled() is
  'Post-migration check: raises jobs_missing with the names of pg_cron jobs that do not exist or are switched off. Granted to no role.';

-- 3. Did they succeed? ------------------------------------------------------------------------------

-- The health check looks for failures across all organizations; without this it would read the
-- whole log. Failures are rare, so the index stays tiny. Not concurrent: it blocks writes to
-- audit_log for a moment, which is fine at pilot size.
create index audit_log_job_failures_idx
  on public.audit_log (action, created_at)
  where action in (
    'organization.anonymise_failed', 'organization.purge_failed', 'organization.retention_failed'
  );

create function private.jobs_succeeded(p_now timestamptz default pg_catalog.clock_timestamp())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_started timestamptz;
begin
  if pg_catalog.to_regclass('cron.job_run_details') is null then
    return false;
  end if;

  for v_job in
    select expected.jobname, expected.max_age, expected.failure_action
    from private.scheduled_jobs() as expected
  loop
    select pg_catalog.max(run.start_time)
    into v_started
    from cron.job as job
    join cron.job_run_details as run on run.jobid = job.jobid
    where job.jobname = v_job.jobname
      and job.active
      and run.status = 'succeeded'
      and run.start_time > p_now - v_job.max_age;

    if v_started is null then
      return false;
    end if;

    -- One organization that failed since that run started. The list is repeated so that the
    -- partial index above can be used. A minute of slack: pg_cron notes the start itself.
    if exists (
      select 1
      from public.audit_log as log
      where log.action in (
          'organization.anonymise_failed', 'organization.purge_failed', 'organization.retention_failed'
        )
        and log.action = v_job.failure_action
        and log.created_at >= v_started - interval '1 minute'
    ) then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

comment on function private.jobs_succeeded(timestamptz) is
  'True when every job of private.scheduled_jobs() succeeded recently enough and no organization failed in its last run. p_now exists for tests. Granted to no role.';

-- 4. The public yes or no -----------------------------------------------------------------------------

create function public.rpc_health()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.jobs_succeeded();
$$;

comment on function public.rpc_health() is
  'anon: true when the scheduled jobs ran well, false when not. Deliberately no names, counts or times. For /healthz/diep.';

-- Grants ------------------------------------------------------------------------------------------------

revoke all on function private.scheduled_jobs() from public, anon, authenticated, service_role;
revoke all on function private.check_jobs_scheduled() from public, anon, authenticated, service_role;
revoke all on function private.jobs_succeeded(timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.rpc_health() from public, anon, authenticated, service_role;

grant execute on function public.rpc_health() to anon;
