# 010: Manager-initiated corrections

**Status:** accepted · 2026-10-03

**Context.** "Oplossen" and "Correctie toevoegen" led nowhere; kiosk-only staff could
not get a forgotten clock-out fixed.

**Decision.** `rpc_manager_correct` writes a `correction_requests` row with
`origin = 'manager'` and approves it through `decide_correction` in one transaction,
under the employee lock and a share lock on the employee row. No new event source, no
hash-chain change. Fresh MFA, scoped per employee, same validation as a request, reason
mandatory, no pending cap, at most 60 per actor per hour. Managers correct employees (or
staff without a login) only; only an owner corrects an owner or their own record
(`self_decided`). The employee reads the row; `origin` is immutable and exported.
Approval of any request (also an employee's own) needs an active employee, or a leaver
inside the grace window below; rejection always works, so pending requests of someone
who left can be closed.

**Grace window (P48, owner decision 2026-12-10).** For 30 days after `left_at` (day 30
is the last; organization time zone) managers with the same hierarchy still correct a
leaver's hours: `rpc_manager_correct` and approving a pending request. Only hours up to
and including `left_at`: every corrected target and every proposed time must fall on or
before that local day (`event_after_left_at`). Day 31 refuses as before
(`employee_inactive`); anonymised people never (`employee_anonymised`); inactive without
`left_at` gets no window. The organization's age window (default 60 days) still applies,
and clocking is untouched. The person page shows "Aanpassen kan tot en met <left_at +
30>" with the wizard link. A clock_out after midnight on the leave day is refused:
`left_at` is the last day worked and offboarding requires `left_at` >= the last event
date. Migration `20261211014800_leaver_grace.sql`.

**Open.** `legal-notes.md` wants records not "silently editable by the employer": we
rely on visibility, reason and audit. Notice and contest (P47, owner decision
2026-12-10): `/app` Klok shows the newest unseen manager change (day, who, reason, what
changed) with "Klopt niet" (secondary to the clock), which opens the question that
undoes the change on its summary step, reason started ("Klopt niet: de aanpassing van
<dag>."), so the employee only taps "Versturen" and the manager sees it in the normal
requests list. Not one request can undo it (a pair added by the manager, a change
changed again): the normal form opens on that day. The reason never carries the
manager's name: it is stored with the request and outlives the manager's anonymisation.
No e-mail, no new table. "Unseen" is the per-device marker of the new-answer dot. The
manager's name on the notice comes through `rpc_manager_correction_authors` (own
approved manager corrections only, never one's own actions), migration `20261211014700`.
An admin could correct a login-less row they clock on themselves (the audit names them).
Scope covers all of an employee's sites, and the inspection export had no correction
history (added in ADR 011).
