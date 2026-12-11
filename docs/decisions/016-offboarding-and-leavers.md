# 016: Offboarding, sessions and what a leaver keeps

**Status:** accepted · 2026-12-11

**Context.** "Uit dienst" signed the person out everywhere, also for employers where
they still work. It was allowed with a shift still open, which nobody could close after
leaving (corrections refuse inactive people). A leaver lost all sight of their own
records at that employer (invariant: employees can always see their own records).

**Decision (owner, 2026-12-10).**

- **Sessions belong to the login, not to one organization.** Access is re-checked live
  on every request (RLS reads the membership), so suspending the membership already ends
  access at that employer; no sign-out is needed for security. `offboard_employee` calls
  `private.revoke_all_sessions` (no grants) only when the login has no other active
  membership; the count is in the `employee.offboarded` audit row (`sessions_revoked`).
- **"Overal afmelden" stays the lost-phone lever** and ends all sessions, also for other
  employers; the confirmation says so without revealing whether there are any. It
  refuses suspended targets (someone who left is no longer ours). It writes its audit
  row in the calling organization only: a row in the other employers' logs would tell
  them about a second employer, let one organization write into another's chain and lock
  two organizations' audit chains in a caller-dependent order (deadlock risk).
- **No open shift at offboarding:** `open_shift` (55000) when the last effective event
  is working or on break, at any site. The manager closes it first (correction "vergeten
  uit te klokken"); if already offboarded, reinstate, correct, offboard again. The
  confirm sheet also says how many correction requests are open (deciding them is
  impossible afterwards); not blocking. The check runs under the employee row lock
  (`FOR UPDATE`). `append_live_event` and `clock_offline` re-check `active` and
  `anonymised_at` after their 1003 lock with `FOR SHARE` on the employee row (pattern of
  `manager_correct`), so a press that raced the offboarding cannot create a shift nobody
  can close; offboarding itself never takes 1003 after its row lock. A voided clock-out
  reopens the shift, so the check reads the last effective event.
- **Leavers keep only the JSON self-export** at that employer until anonymisation: no
  live screens, no correction requests. `my_data_export` includes suspended memberships
  with `left_at` set and no anonymisation (audited per org as
  `employee.self_data_exported`); never a merely suspended member. The download lives at
  `/mijn-gegevens` (outside `/app`, which a leaver of their only employer cannot enter);
  `/geen-toegang` shows one link, only when `rpc_has_leaver_records()` says so. The
  download still writes `employee.self_data_exported` in the former employer's log
  (accepted, for accountability).

**Later (P48).** A 30-day window in which managers may still correct a leaver's hours
from before the leave date. Nothing here blocks it: `left_at` stays the leave date and
the checks that refuse inactive people live in `manager_correct` / `decide_correction`
only.
