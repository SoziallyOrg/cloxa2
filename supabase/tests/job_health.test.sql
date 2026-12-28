begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

select plan(15);

-- Fixtures (rolled back). Only the runs below count.
insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-00000006000a', 'Health Org A');

delete from cron.job_run_details;

-- One run of a job, `p_ago` before now.
create function pg_temp.ran(p_job text, p_ago interval, p_status text default 'succeeded')
returns void
language sql
as $$
  insert into cron.job_run_details (jobid, runid, database, username, command, status, start_time, end_time)
  select job.jobid,
    (select coalesce(max(run.runid), 0) + 1000000 from cron.job_run_details as run),
    job.database, job.username, job.command, p_status,
    clock_timestamp() - p_ago, clock_timestamp() - p_ago
  from cron.job as job
  where job.jobname = p_job;
$$;

-- Grants --------------------------------------------------------------------------------------

select ok(
  not exists (
    select 1
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) as api (role)
    cross join unnest(array[
      'private.scheduled_jobs()', 'private.check_jobs_scheduled()', 'private.jobs_succeeded(timestamptz)'
    ]) as fn (signature)
    where has_function_privilege(api.role, fn.signature, 'EXECUTE')
  ),
  'no API role can run the functions with job names'
);
select ok(has_function_privilege('anon', 'public.rpc_health()', 'EXECUTE'), 'the public key may ask');
select is(
  pg_get_function_result('public.rpc_health()'::regprocedure), 'boolean',
  'the public answer is one yes or no'
);

-- Scheduled ------------------------------------------------------------------------------------

select is(private.check_jobs_scheduled(), 'jobs_ok: 5 jobs scheduled', 'the migrations scheduled all five jobs');

-- Succeeded ------------------------------------------------------------------------------------

select is(private.jobs_succeeded(), false, 'jobs that never ran are not ok');

do $$
begin
  perform pg_temp.ran(jobname, interval '1 hour') from private.scheduled_jobs();
end;
$$;

select is(private.jobs_succeeded(), true, 'five recent good runs are ok');

set local role anon;
select is(public.rpc_health(), true, 'anon reads the same answer');
select throws_ok($$select private.jobs_succeeded()$$, '42501', null, 'anon cannot run the private check');
reset role;

select is(
  private.jobs_succeeded(clock_timestamp() + interval '2 hours 30 minutes'), false,
  'the hourly job counts as stopped after three hours'
);

-- The nightly retention job failed for its only recent run.
update cron.job_run_details set status = 'failed'
where jobid = (select jobid from cron.job where jobname = 'cloxa-retention');
select is(private.jobs_succeeded(), false, 'a failed run is not a good run');

do $$
begin
  perform pg_temp.ran('cloxa-retention', interval '30 minutes');
end;
$$;
select is(private.jobs_succeeded(), true, 'a later good run clears it');

-- The job succeeded, but it caught an error for one organization.
do $$
begin
  perform private.write_audit(
    '10000000-0000-4000-8000-00000006000a', 'organization.retention_failed', 'organization',
    '10000000-0000-4000-8000-00000006000a', '{"errors": 1}'
  );
end;
$$;
select is(private.jobs_succeeded(), false, 'a failure for one organization is not ok');

-- The next night went well (two minutes on, so the failure above lies before that run).
do $$
begin
  perform pg_temp.ran('cloxa-retention', interval '-2 minutes');
end;
$$;
select is(private.jobs_succeeded(), true, 'and is cleared by the next good run');

-- Not scheduled, or switched off -----------------------------------------------------------------

do $$
begin
  perform cron.unschedule('cloxa-integrity');
  perform cron.alter_job(
    job_id := (select jobid from cron.job where jobname = 'cloxa-purge-closed'), active := false
  );
end;
$$;
select throws_ok(
  $$select private.check_jobs_scheduled()$$, '55000', 'jobs_missing: cloxa-integrity, cloxa-purge-closed',
  'the deploy check names a missing and a switched-off job'
);
select is(private.jobs_succeeded(), false, 'a job that is gone is not ok, whatever ran before');

select * from finish();
rollback;
