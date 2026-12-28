begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';

select plan(14);

create function pg_temp.h(p_label text)
returns bytea
language sql
immutable
as $$
  select extensions.digest(p_label, 'sha256');
$$;
grant execute on function pg_temp.h(text) to service_role;

-- One request for a code: p_email from p_ip.
create function pg_temp.request(p_email text, p_ip text)
returns table (allowed boolean, retry_after integer, network boolean)
language sql
as $$
  select attempt.allowed, attempt.retry_after, attempt.network
  from public.rpc_auth_attempt(
    'otp_request', pg_temp.h(p_email), pg_temp.h(p_ip), pg_temp.h(p_email || ' ' || p_ip)
  ) as attempt;
$$;
grant execute on function pg_temp.request(text, text) to service_role;

create temporary table outcome (label text, n integer, allowed boolean, retry_after integer, network boolean)
  on commit drop;
grant select, insert on outcome to service_role;

-- Grants ------------------------------------------------------------------------------------

select ok(
  pg_catalog.has_function_privilege('service_role', 'public.rpc_auth_attempt_undo(bytea)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', 'public.rpc_auth_attempt_undo(bytea)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('anon', 'public.rpc_auth_attempt_undo(bytea)', 'EXECUTE'),
  'taking an attempt back is for service_role only'
);
select ok(
  not pg_catalog.has_function_privilege('service_role', 'private.auth_attempt_undo(bytea)', 'EXECUTE'),
  'the private function behind it is for nobody'
);

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';

-- A team of 100 on one Wi-Fi -----------------------------------------------------------------

insert into outcome
select 'team', n, attempt.*
from generate_series(1, 100) as n
cross join lateral pg_temp.request('team' || n || '@example.test', '192.0.2.10') as attempt;
select is(
  (select count(*) from outcome where label = 'team' and allowed),
  100::bigint, 'a hundred people behind one IP all get their code'
);

insert into outcome
select 'check', n, attempt.allowed, attempt.retry_after, attempt.network
from generate_series(1, 100) as n
cross join lateral public.rpc_auth_attempt(
  'otp_verify', pg_temp.h('team' || n || '@example.test'), pg_temp.h('192.0.2.10'), pg_temp.h('team-flow-' || n)
) as attempt;
select is(
  (select count(*) from outcome where label = 'check' and allowed),
  100::bigint, 'and can all type it'
);

-- The limit of one address stays silent; it still counts for the IP --------------------------

insert into outcome
select 'one', n, attempt.*
from generate_series(1, 10) as n
-- With n in it: else Postgres asks once and repeats the answer.
cross join lateral pg_temp.request(case when n > 0 then 'one@example.test' end, '192.0.2.20') as attempt;
select results_eq(
  $$select count(*) filter (where allowed), bool_or(network) from outcome where label = 'one'$$,
  $$values (3::bigint, false)$$,
  'an address over its own limit is refused without the word network'
);
insert into outcome
select 'fill', n, attempt.*
from generate_series(1, 140) as n
cross join lateral pg_temp.request('fill' || n || '@example.test', '192.0.2.20') as attempt;
select is(
  (select count(*) from outcome where label = 'fill' and allowed),
  140::bigint, 'the IP has room for 150 requests, the refused ones included'
);
insert into outcome select 'fresh', 1, attempt.* from pg_temp.request('fresh@example.test', '192.0.2.20') as attempt;
insert into outcome select 'spent', 1, attempt.* from pg_temp.request('one@example.test', '192.0.2.20') as attempt;
select results_eq(
  $$select allowed, network from outcome where label in ('fresh', 'spent')$$,
  $$values (false, true), (false, true)$$,
  'then every address gets the same answer: the network'
);
select ok(
  (select bool_and(retry_after between 890 and 900) from outcome where label in ('fresh', 'spent')),
  'with the wait of the IP'
);
select results_eq(
  $$select allowed, network from pg_temp.request('fresh@example.test', '192.0.2.21')$$,
  $$values (true, false)$$,
  'another network is not affected'
);

-- A code check that never reached Supabase ------------------------------------------------------

do $$ begin perform public.rpc_auth_attempt('totp_verify', null, null, pg_temp.h('user-9')) from generate_series(1, 5); end $$;
select results_eq(
  $$select allowed, network from public.rpc_auth_attempt('totp_verify', null, null, pg_temp.h('user-9'))$$,
  $$values (false, false)$$,
  'five checks block the user'
);
select lives_ok(
  $$select public.rpc_auth_attempt_undo(pg_temp.h('user-9'))$$,
  'one of them was never checked'
);
insert into outcome
select 'totp', n, attempt.allowed, attempt.retry_after, attempt.network
from generate_series(1, 2) as n
cross join lateral public.rpc_auth_attempt(
  'totp_verify', null, null, case when n > 0 then pg_temp.h('user-9') end
) as attempt;
select is(
  (select count(*) from outcome where label = 'totp' and allowed),
  1::bigint, 'that gives one try back, not all five'
);
select lives_ok(
  $$select public.rpc_auth_attempt_undo(pg_temp.h('nobody'))$$,
  'nothing to take back is no error'
);
select throws_ok(
  $$select public.rpc_auth_attempt_undo('\x0102'::bytea)$$,
  '22023', 'invalid_input', 'hashes must be 32 bytes (sha256)'
);
reset role;

select * from finish();
rollback;
