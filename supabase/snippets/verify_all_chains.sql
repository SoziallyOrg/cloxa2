-- Verify both hash chains (clock_events, audit_log) of every organization.
--
-- Run as `postgres` (Supabase SQL editor, or psql with the database password).
-- The private.verify_* functions are granted to no client role; the table and
-- function owner may run them. See docs/runbooks/integrity.md and restore.md.
--
-- Read-only: only SELECTs and the STABLE private.verify_clock_chain /
-- private.verify_audit_chain functions, which write nothing (unlike
-- public.rpc_verify_chains, which adds an audit row). To make Postgres enforce
-- it, run it from psql as:
--   psql "<connection string>" -c 'set default_transaction_read_only = on' \
--     -f supabase/snippets/verify_all_chains.sql
--
-- Per organization:
--   *_broken_id      null = the chain verifies. Otherwise the first row that
--                    breaks it; when that id no longer exists in the table, it is
--                    the recorded head id and rows at the end are missing.
--   *_rows           rows in the table now.
--   *_head_length    length recorded in private.hash_chain_heads (null = no rows
--                    ever written). Equal to *_rows when the chain is intact.
--   *_head_id/hash   recorded head. Save this output before and after a restore
--                    or a Postgres upgrade and compare the two.
--   *_last_at        newest row (server time, UTC).
--
-- Output holds organization ids and names, row ids and hashes: no employee data.
-- Large organizations take longer (the walk follows every link once).

select
  org.id as organization_id,
  org.name as organization_name,
  private.verify_clock_chain(org.id) as clock_broken_id,
  private.verify_audit_chain(org.id) as audit_broken_id,
  (
    select pg_catalog.count(*)
    from public.clock_events as event
    where event.organization_id = org.id
  ) as clock_rows,
  clock_head.length as clock_head_length,
  clock_head.head_id as clock_head_id,
  pg_catalog.encode(clock_head.head_hash, 'hex') as clock_head_hash,
  (
    select pg_catalog.max(event.server_at)
    from public.clock_events as event
    where event.organization_id = org.id
  ) as clock_last_at,
  (
    select pg_catalog.count(*)
    from public.audit_log as log
    where log.organization_id = org.id
  ) as audit_rows,
  audit_head.length as audit_head_length,
  audit_head.head_id as audit_head_id,
  pg_catalog.encode(audit_head.head_hash, 'hex') as audit_head_hash,
  (
    select pg_catalog.max(log.created_at)
    from public.audit_log as log
    where log.organization_id = org.id
  ) as audit_last_at
from public.organizations as org
left join private.hash_chain_heads as clock_head
  on clock_head.organization_id = org.id
  and clock_head.chain = 'clock_events'
left join private.hash_chain_heads as audit_head
  on audit_head.organization_id = org.id
  and audit_head.chain = 'audit_log'
order by org.created_at, org.id;
