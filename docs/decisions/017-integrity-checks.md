# 017: Nightly hash-chain check

**Status:** accepted · 2026-12-11 **Context.** Chains (ADR 004, 007) were only verified
on demand; the byte format was not pinned by literal tests. **Decision.**
`private.run_integrity_check()` (granted to no role) runs in the database as pg_cron job
`cloxa-integrity`, 02:30 UTC after retention. It calls `verify_clock_chain` and
`verify_audit_chain` per organization (not `verify_chains`: no audit row, so the chains
stay as they are), stores row count and head hash in `private.integrity_checks`, and
raises on a break or when a chain has fewer rows than at the previous run. The raise
rolls the run back, so the table holds green runs only and the baseline never moves
down; the failure shows in `cron.job_run_details` (ids in `return_message`). No secrets,
nothing sent to HQ. `deploy.yml` runs it after `supabase db push`, before the container
swap. `chain_vectors.test.sql` pins canonical text and sha256 of fixed rows: change a
canonical function only by adding suffixes. **Consequences.** Not detectable: a rollback
or truncation by someone who can also rewrite `integrity_checks` and the heads, or a
restore of the whole database to an older state. That needs an anchor outside the
database (deferred). Nobody is alerted; the owner reads the cron history.
