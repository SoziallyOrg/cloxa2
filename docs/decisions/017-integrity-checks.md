# 017: Nightly hash-chain check

**Status:** accepted · 2026-12-11

**Context.** Chains (ADR 004, 007) were only verified on demand; their bytes were not
pinned.

**Decision.** `private.run_integrity_check()` (no grants) runs in the database as
pg_cron job `cloxa-integrity`, 02:30 UTC. Per organization it calls `verify_clock_chain`
and `verify_audit_chain` (not `verify_chains`: no audit row), stores row count and head
hash in `private.integrity_checks`, and raises on a break, fewer rows than the previous
run, or a previous head that is gone (rewritten history). The raise rolls the run back:
the table holds green runs only, and the failure shows in `cron.job_run_details`. No
secrets, nothing to HQ. `deploy.yml` runs it after `db push`, before the container swap,
printing no ids (public log). `chain_vectors.test.sql` pins the bytes: only add
suffixes. The table grows ~2 rows per organization per night; pruning comes later.

**Amended 2026-12-28.** One statement for everything would hit the 2-minute limit from
about a million rows. The night and the deploy now call `private.integrity_step()` until
nothing is left (short transactions; `private.integrity_walks` keeps how far each chain
is), then `private.integrity_report()`, which raises. Every chain is still walked in
full each time: checking only new rows would hide a changed old one. Jobs:
`cloxa-integrity-step` (03:00-04:58 UTC, every 2 minutes) and `cloxa-integrity` (05:00).
A broken chain no longer rolls back the green ones.

**Consequences.** Not detectable: a rollback or truncation by someone who can also
rewrite `integrity_checks` and the heads, or a restore of the whole database to an older
state (needs an external anchor). No alert: the owner reads the cron history.
