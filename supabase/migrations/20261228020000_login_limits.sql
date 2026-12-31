-- Login limits for a whole team behind one IP address (ADR 003), and an attempt that
-- was never checked is given back.
--
--   otp_request  IP: 150 per 15 min (was 20). A team of 100 on one Wi-Fi, half of them
--                asking for a second code, fits; the 21st person used to get no mail
--                and no word about it. Per address nothing changes: 3 per 15 min from
--                one IP, 10 per hour in total.
--   otp_verify   IP: 200 per 15 min (was 30): the same team, everyone one typing error.
--                Guessing stays bounded per flow (5) and by the requests per address.
--   `network`    new in the answer: the limit of the IP was reached. The login screen
--                may say so, because it depends on the IP only: `retry_after` is then the
--                wait of the IP, and every request counts for the IP, also one that is
--                refused for its address.
--   undo         rpc_auth_attempt_undo takes back one TOTP attempt when Supabase gave no
--                answer (busy, down): the person's own five are for wrong codes. One, not
--                all: a reset would let somebody who causes such errors guess on.
--
-- The return type changes, so both functions are dropped and made again with the same
-- arguments: the previous release reads the fields it knows. Body from
-- 20260928160000_auth_limiter_v3.sql; only the lines about the IP and the answer differ.

drop function public.rpc_auth_attempt(text, bytea, bytea, bytea);
drop function private.auth_attempt_v3(text, bytea, bytea, bytea);

create function private.auth_attempt_v3(
  p_kind text,
  p_email_hash bytea,
  p_ip_hash bytea,
  p_subject_hash bytea
)
returns table (allowed boolean, retry_after integer, paused boolean, network boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_retry integer := 0;
  v_global integer := 0;
  v_network integer := 0;
begin
  if p_kind is null
    or p_kind not in ('otp_request', 'otp_verify', 'link_verify', 'totp_verify')
    or (p_email_hash is not null and octet_length(p_email_hash) <> 32)
    or (p_ip_hash is not null and octet_length(p_ip_hash) <> 32)
    or (p_subject_hash is not null and octet_length(p_subject_hash) <> 32)
    -- otp_request: the subject is the email + IP pair, so both or neither.
    or (p_kind = 'otp_request' and (p_email_hash is null or (p_ip_hash is null) <> (p_subject_hash is null)))
    or (p_kind = 'otp_verify' and (p_email_hash is null or p_subject_hash is null))
    or (p_kind = 'link_verify' and (p_email_hash is not null or p_subject_hash is not null))
    or (p_kind = 'totp_verify' and (p_subject_hash is null or p_email_hash is not null or p_ip_hash is not null))
  then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- Serialize per key so parallel calls cannot all slip under a limit. Fixed
  -- order: email/subject (1004, 1006) before IP (1005). link_verify only
  -- reads, so it takes no lock.
  if p_kind in ('otp_request', 'otp_verify') then
    perform pg_catalog.pg_advisory_xact_lock(1004, pg_catalog.hashtext(pg_catalog.encode(p_email_hash, 'hex')));
  end if;
  if p_kind = 'totp_verify' then
    perform pg_catalog.pg_advisory_xact_lock(1006, pg_catalog.hashtext(pg_catalog.encode(p_subject_hash, 'hex')));
  end if;
  if p_kind in ('otp_request', 'otp_verify') and p_ip_hash is not null then
    perform pg_catalog.pg_advisory_xact_lock(1005, pg_catalog.hashtext(pg_catalog.encode(p_ip_hash, 'hex')));
  end if;

  delete from private.auth_attempts as expired
  where expired.created_at < v_now - interval '24 hours';

  case p_kind
    when 'otp_request' then
      v_retry := private.auth_window_retry_after(p_email_hash, 'otp_request_email', 10, interval '1 hour', v_now);
      if p_ip_hash is not null then
        v_network := private.auth_window_retry_after(p_ip_hash, 'otp_request', 150, interval '15 minutes', v_now);
        v_retry := greatest(
          v_retry,
          private.auth_window_retry_after(p_subject_hash, 'otp_request', 3, interval '15 minutes', v_now),
          v_network
        );
        -- Counted for the IP even when the address itself is refused: `network` is
        -- shown to the person, so it may not depend on what happened to an address.
        if v_network = 0 then
          insert into private.auth_attempts (key_hash, kind) values (p_ip_hash, 'otp_request');
        end if;
      end if;
      if v_retry = 0 then
        insert into private.auth_attempts (key_hash, kind) values (p_email_hash, 'otp_request_email');
        if p_ip_hash is not null then
          insert into private.auth_attempts (key_hash, kind) values (p_subject_hash, 'otp_request');
        end if;
      end if;

    when 'otp_verify' then
      v_retry := private.auth_lockout_retry_after(p_subject_hash, 'otp_verify', 5, interval '15 minutes', v_now);
      if p_ip_hash is not null then
        v_network := private.auth_window_retry_after(p_ip_hash, 'otp_verify_ip', 200, interval '15 minutes', v_now);
        v_retry := greatest(v_retry, v_network);
      end if;
      if v_retry = 0 then
        insert into private.auth_attempts (key_hash, kind) values (p_subject_hash, 'otp_verify');
        if p_ip_hash is not null then
          insert into private.auth_attempts (key_hash, kind) values (p_ip_hash, 'otp_verify_ip');
        end if;
      end if;

    when 'link_verify' then
      -- Nothing is recorded here: successes never count.
      v_global := private.auth_window_retry_after(
        private.auth_global_key(), 'link_verify_global', 300, interval '10 minutes', v_now
      );
      if p_ip_hash is not null then
        v_retry := private.auth_window_retry_after(p_ip_hash, 'link_verify', 30, interval '15 minutes', v_now);
      end if;
      v_retry := greatest(v_retry, v_global);

    when 'totp_verify' then
      v_retry := private.auth_lockout_retry_after(p_subject_hash, 'totp_verify', 5, interval '15 minutes', v_now);
      if v_retry = 0 then
        insert into private.auth_attempts (key_hash, kind) values (p_subject_hash, 'totp_verify');
      end if;
  end case;

  -- With the limit of the IP reached, the wait is the wait of the IP too.
  return query select
    v_retry = 0,
    case when v_network > 0 then v_network else v_retry end,
    v_global > 0,
    v_network > 0;
end;
$$;

comment on function private.auth_attempt_v3(text, bytea, bytea, bytea) is
  'Attempt limiter v3: checks (and, except for link_verify, records) an attempt; hashes only.';

create function public.rpc_auth_attempt(
  p_kind text,
  p_email_hash bytea,
  p_ip_hash bytea,
  p_subject_hash bytea
)
returns table (allowed boolean, retry_after integer, paused boolean, network boolean)
language sql
volatile
security definer
set search_path = ''
as $$
  select * from private.auth_attempt_v3(p_kind, p_email_hash, p_ip_hash, p_subject_hash);
$$;

comment on function public.rpc_auth_attempt(text, bytea, bytea, bytea) is
  'service_role only: check an attempt (otp_request with the email+IP pair, otp_verify with a flow hash, link_verify, totp_verify). `paused` means link sign-in is paused for everyone, `network` that the limit of the IP was reached.';

create function private.auth_attempt_undo(p_subject_hash bytea)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_subject_hash is null or octet_length(p_subject_hash) <> 32 then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- The same lock as recording one, so two at once never take back the same row.
  perform pg_catalog.pg_advisory_xact_lock(1006, pg_catalog.hashtext(pg_catalog.encode(p_subject_hash, 'hex')));

  delete from private.auth_attempts as undone
  where undone.id = (
    select newest.id
    from private.auth_attempts as newest
    where newest.key_hash = p_subject_hash
      and newest.kind = 'totp_verify'
    order by newest.created_at desc, newest.id desc
    limit 1
  );
end;
$$;

comment on function private.auth_attempt_undo(bytea) is
  'Takes back the newest TOTP attempt of one user hash.';

create function public.rpc_auth_attempt_undo(p_subject_hash bytea)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.auth_attempt_undo(p_subject_hash);
$$;

comment on function public.rpc_auth_attempt_undo(bytea) is
  'service_role only: take back one TOTP attempt that Supabase Auth never checked.';

revoke all on function private.auth_attempt_v3(text, bytea, bytea, bytea)
  from public, anon, authenticated, service_role;
revoke all on function private.auth_attempt_undo(bytea) from public, anon, authenticated, service_role;
revoke all on function public.rpc_auth_attempt(text, bytea, bytea, bytea)
  from public, anon, authenticated, service_role;
revoke all on function public.rpc_auth_attempt_undo(bytea) from public, anon, authenticated, service_role;
grant execute on function public.rpc_auth_attempt(text, bytea, bytea, bytea) to service_role;
grant execute on function public.rpc_auth_attempt_undo(bytea) to service_role;
