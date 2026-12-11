# 014: Changing a member's role and a manager's sites

**Status:** accepted · 2026-12-11

**Context.** After an invitation was accepted, nothing could change `memberships.role`
or the sites a manager manages (ADR 012 listed "no role edits" as open).

**Decision (owner, 2026-12-10).** Two RPCs, both owner/admin only, fresh MFA (AAL2),
audited, 60 per actor per hour, another organization answers `not_authorized`.
`rpc_change_member_role(employee, role)`: the owner sets admin, manager or employee,
never owner; an admin only switches employee and manager; managers never change roles;
nobody changes their own role; an owner can never be changed, so the last owner cannot
be lost. Active memberships only. Ownership transfer stays an operator job (CLI later).
Promotion to manager seeds the managed sites from the person's own active sites (at
least one, else `site_required`). A drop in rank deletes the manager's membership sites
in the same transaction, then calls `sign_out_everywhere` (the role is read from
`memberships`, there is no token claim, so this is defence in depth; it ends sessions in
every organization, as that function always does).
`rpc_set_manager_sites(employee, sites)`: replaces the sites of an active manager
(`checked_site_ids`: active, same organization; at least one). Audit rows
`member.role_changed {employee_id, from, to[, site_ids]}` and
`member.sites_changed {employee_id, previous_site_ids, site_ids}`: ids only.

**Invitations.** `already_member` for a suspended member (someone who left) is now
`already_member_suspended` (same error code, still refused; no re-invite of leavers) so
the screen can point to "Terug in dienst".

**UI.** Person page, owner/admin only: rows "Rol" and, for a manager, "Beheert
locaties".
