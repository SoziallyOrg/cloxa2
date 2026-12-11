-- DB hygiene (P33).
--
-- 1. private.purge_attempts(): the privacy notice says hashed IP and e-mail
--    addresses for abuse protection are kept at most 24 hours. Until now the
--    rows in private.auth_attempts and private.kiosk_attempts were only
--    deleted by the next limiter or kiosk call, so after a quiet period they
--    outlived 24 hours. An hourly job now purges them (and pairing codes
--    that expired over a day ago, which nothing can use any more). Every
--    limiter window is 24 hours or shorter and the limiters already delete
--    these rows themselves, so their behaviour does not change.
-- 2. Two indexes on public.clock_events for the org-wide time-window reads
--    (inspection export, manager dashboard): (organization_id, occurred_at, id)
--    and, for corrections only, (organization_id, server_at, id). Built
--    inside the migration transaction (not concurrently): the table is small
--    at pilot, so the short lock is fine.

-- Purge ---------------------------------------------------------------------------------------

create function private.purge_attempts()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_auth integer;
  v_kiosk integer;
  v_pairing integer;
begin
  -- skip locked: never wait for (or block) a limiter call that is purging
  -- the same rows; the next run picks up whatever was skipped.
  delete from private.auth_attempts as expired
  where expired.id in (
    select old.id
    from private.auth_attempts as old
    where old.created_at < v_now - interval '24 hours'
    for update skip locked
  );
  get diagnostics v_auth = row_count;

  delete from private.kiosk_attempts as expired
  where expired.id in (
    select old.id
    from private.kiosk_attempts as old
    where old.created_at < v_now - interval '24 hours'
    for update skip locked
  );
  get diagnostics v_kiosk = row_count;

  -- Same cut-off as private.kiosk_issue_code already applies.
  delete from private.kiosk_pairing_codes as expired
  where expired.code_hash in (
    select old.code_hash
    from private.kiosk_pairing_codes as old
    where old.expires_at < v_now - interval '1 day'
    for update skip locked
  );
  get diagnostics v_pairing = row_count;

  return pg_catalog.jsonb_build_object(
    'auth_attempts_purged', v_auth,
    'kiosk_attempts_purged', v_kiosk,
    'pairing_codes_purged', v_pairing
  );
end;
$$;

comment on function private.purge_attempts() is
  'Hourly job (pg_cron): deletes auth and kiosk attempt rows older than 24 hours and pairing codes expired over a day ago. Granted to no role.';

revoke all on function private.purge_attempts() from public, anon, authenticated, service_role;

-- Indexes -------------------------------------------------------------------------------------

create index clock_events_org_occurred_at_idx
  on public.clock_events (organization_id, occurred_at, id);

create index clock_events_org_correction_server_at_idx
  on public.clock_events (organization_id, server_at, id)
  where source = 'correction';

-- Schedule ------------------------------------------------------------------------------------

-- Every hour on the hour (UTC). Same guard as the retention job: where pg_cron
-- is unavailable the migration still applies and the limiters keep purging
-- on their next call. The job runs as the migration owner (postgres), which
-- owns private.purge_attempts.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: private.purge_attempts() is not scheduled';
    return;
  end if;

  begin
    create extension if not exists pg_cron with schema pg_catalog;
    execute $job$
      select cron.schedule('cloxa-purge-attempts', '0 * * * *', 'select private.purge_attempts()')
    $job$;
  exception when others then
    raise notice 'pg_cron could not be enabled (%): private.purge_attempts() is not scheduled', sqlerrm;
  end;
end;
$$;

-- Lint -------------------------------------------------------------------------------------------

-- 4. my_pending_invitations reads clock_timestamp(), which is VOLATILE; it was
--    declared STABLE, which `supabase db lint --fail-on warning` flags. Only the
--    declared volatility changes, not the body.
alter function private.my_pending_invitations() volatile;
alter function public.rpc_my_pending_invitations() volatile;
