# 015: A login for someone who already clocks on the kiosk

**Status:** accepted · 2026-12-11

**Context.** `invite_member` always creates a new employee row, so a kiosk-only person
(ADR 012) could not get a login on their own record without a duplicate.

**Decision.** `rpc_invite_existing_employee(employee, email, role = 'employee')`. The
organization comes from the employee row, never from input; another organization's or an
invisible id is `not_authorized`. Same gates as `invite_member` (fresh MFA, managers
invite role `employee` for people they see, 60 per actor per hour on `member.invited`,
e-mail already member / invited). Under advisory lock 1003 the record must be active,
not left, not anonymised, without `user_id` and without open invitation. Name, code,
statute and sites are the record's own; the kiosk PIN is untouched. Audit:
`member.invited` with `existing: true` (no new action). An expired open invitation of
the person is closed first.

**Marker.** `invitations.for_existing_employee`: `close_invitation` (decline, expiry,
revoke, failed mail) then only unlinks the login and removes the unused membership; the
person stays in service. `link_invited_user` now requires an active, non-anonymised
record for all invitations (`employee_unavailable`).

**Unchanged (ADR 012).** Neutral success text; a login active elsewhere accepts on
`/kies-organisatie`; the mail step is the team page's `deliverInvite`.

**Accepted risk.** A privileged inviter could attach an address they control to a
colleague's kiosk-only record. Accepted: managers can already reset that person's PIN
and correct hours. Mitigated by fresh MFA, scope, the audit row, and the owner/admin
line "App-toegang: uitgenodigd door ... op ..." on the person page, so a stray login can
be spotted and removed.

**UI.** Person page: "Uitnodigen voor de app" (e-mail, role for owner/admin) for people
without login or open invitation, then back on the page with a confirmation.
