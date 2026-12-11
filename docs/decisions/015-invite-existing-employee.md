# 015: A login for someone who already clocks on the kiosk

**Status:** accepted · 2026-12-11

**Context.** `invite_member` always creates a new employee row, so a kiosk-only person
(ADR 012) could never get a login on their own record without a duplicate.

**Decision.** `rpc_invite_existing_employee(employee, email, role = 'employee')`. The
organization is read from the employee row (never from input); another organization's or
an invisible id is `not_authorized`. Same gates as `invite_member`: fresh MFA, managers
invite role `employee` only and only people they see (`can_see_employee`), 60 per actor
per hour on the `member.invited` audit rows, e-mail already a member / already invited.
Under advisory lock 1003 (employee) the record must be active, not left, not anonymised,
have no `user_id` and no open invitation. Name, code, statute, language and sites are
the record's own (site ids = its active assignments); nothing about the person is input.
The kiosk PIN is untouched. An expired open invitation of the same person is closed
first. Audit: `member.invited` with `existing: true` (no new action, so `describe.ts` is
unchanged).

**Marker.** `invitations.for_existing_employee`. `close_invitation` (decline, expiry,
revoke, failed mail) then only unlinks the login and removes the unused membership; it
never sets `active = false` / `left_at`, so the person keeps clocking.
`link_invited_user` now also requires an active, non-anonymised record
(`employee_unavailable`), for all invitations: someone who left while the invitation
waited gets no login.

**Unchanged (ADR 012).** Neutral success (the screen never says whether an address has a
login elsewhere); a login active elsewhere accepts on `/kies-organisatie`; mail steps
are the team page's `deliverInvite`.

**UI.** Person page: "Uitnodigen voor de app" (e-mail, plus a role for owner/admin) for
people without login and open invitation; with an open invitation a row points to
"Uitgenodigd".
