-- Who sees what, worked out once per query, and the activity log for owners and admins only.
--
-- 1. audit_log: the policy asked only private.is_privileged, so a manager of one site could read
--    through the API who did what at every site. Now: active owner or admin with fresh MFA, as
--    the page "Activiteitenlog" already asks. No other reader changes: exports, retention, the
--    per-person export and the rate limits read the table inside definer functions.
--    The other privileged policies were checked for the same gap and have none: exports
--    (export_scope_ok: a manager only exports whose sites are all theirs), kiosk_devices (managed
--    sites), invitations (the ones they sent), memberships (own row; owner/admin all),
--    correction_requests and employee_module_data (can_see_employee). org_modules is for every
--    active member on purpose.
--
-- 2. Speed: the policies called private.can_see_employee(employee_id) for every row a query
--    looked at (a week of 200 people: thousands of calls, each with four lookups). Now the set of
--    visible ids comes from an uncorrelated subquery: PostgreSQL runs it once per statement and
--    looks each row up in the hashed result (supabase.com/docs "Row Level Security performance":
--    "Avoid joins in policy expressions").
--
-- Same visibility, case by case. can_see_employee(e) is true when ONE active membership of the
-- caller in e's organization exists AND (self OR (fresh MFA AND (owner/admin OR (manager AND a
-- managed site is one of e's sites)))). An OR under EXISTS is a union, so visible_employee_ids()
-- returns the three branches one after the other, each with the same conditions:
--
--   caller                                 old rule              branch that gives it
--   employee                               own row               self
--   owner/admin, fresh MFA                 whole organization    organization
--   manager, fresh MFA                     people on their       sites (and self)
--                                          sites, and self
--   manager without managed sites          self                  self
--   any privileged role without fresh      self                  self; has_fresh_mfa() closes the
--   MFA (no aal2, older than 12 hours,                           other two
--   session revoked, malformed claims)
--   suspended or invited membership        nothing               every branch asks 'active'
--   no membership, no login, anon          nothing               auth.uid() matches no row
--   member of two organizations            per organization      every branch joins the employee
--                                                                on the membership's organization
--   the person seen left, is inactive,     no difference: the    not looked at either
--   suspended, anonymised or without       old rule does not
--   a login                                look at it
--   someone on several of the sites        once                  repeated ids; IN does not care
--   row without employee_id                not visible           NULL IN (...) is never true
--   (site_assignments of managers)
--
-- admin_organization_ids() is "is_privileged(org) and current_membership(org).role in
-- ('owner', 'admin')": fresh MFA, one membership row (unique per organization and login), active,
-- owner or admin.
--
-- private.can_see_employee stays, unchanged: functions use it for one person at a time.
-- supabase/tests/visible_sets.test.sql compares both rules for every kind of caller.
-- No locks. The previous web release reads the same rows, except managers in audit_log, which no
-- screen offers them.

create function private.visible_employee_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  -- Self: no privilege needed.
  select employee.id
  from public.memberships as membership
  join public.employees as employee
    on employee.organization_id = membership.organization_id
   and employee.user_id = membership.user_id
  where membership.user_id = (select auth.uid())
    and membership.status = 'active'
  union all
  -- Owner and admin, fresh MFA: the organization.
  select employee.id
  from public.memberships as membership
  join public.employees as employee
    on employee.organization_id = membership.organization_id
  where membership.user_id = (select auth.uid())
    and membership.status = 'active'
    and membership.role in ('owner', 'admin')
    and (select private.has_fresh_mfa())
  union all
  -- Manager, fresh MFA: the people on a managed site.
  select employee.id
  from public.memberships as membership
  join public.site_assignments as managed
    on managed.membership_id = membership.id
  join public.site_assignments as assigned
    on assigned.site_id = managed.site_id
   and assigned.organization_id = managed.organization_id
  join public.employees as employee
    on employee.id = assigned.employee_id
   and employee.organization_id = membership.organization_id
  where membership.user_id = (select auth.uid())
    and membership.status = 'active'
    and membership.role = 'manager'
    and (select private.has_fresh_mfa());
$$;

comment on function private.visible_employee_ids() is
  'Every employee for whom private.can_see_employee is true, as a set, for RLS policies (id in (select ...)): computed once per statement. Change both together.';

create function private.admin_organization_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select membership.organization_id
  from public.memberships as membership
  where membership.user_id = (select auth.uid())
    and membership.status = 'active'
    and membership.role in ('owner', 'admin')
    and (select private.has_fresh_mfa());
$$;

comment on function private.admin_organization_ids() is
  'Organizations where the caller is an active owner or admin with fresh MFA, for RLS policies.';

revoke all on function private.visible_employee_ids() from public, anon, authenticated, service_role;
revoke all on function private.admin_organization_ids() from public, anon, authenticated, service_role;

-- RLS policies call them as the requesting role. Both answer about the caller only.
grant execute on function private.visible_employee_ids() to authenticated;
grant execute on function private.admin_organization_ids() to authenticated;

drop policy audit_log_select_privileged on public.audit_log;
create policy audit_log_select_admin
on public.audit_log
for select
to authenticated
using (organization_id in (select private.admin_organization_ids()));

alter policy employees_select_visible on public.employees
using (id in (select private.visible_employee_ids()));

alter policy clock_events_select_visible on public.clock_events
using (employee_id in (select private.visible_employee_ids()));

alter policy correction_requests_select_visible on public.correction_requests
using (employee_id in (select private.visible_employee_ids()));

alter policy schedules_select_visible on public.schedules
using (employee_id in (select private.visible_employee_ids()));

alter policy employee_pins_select_visible on public.employee_pins
using (employee_id in (select private.visible_employee_ids()));

alter policy employee_module_data_select_visible on public.employee_module_data
using (employee_id in (select private.visible_employee_ids()));

alter policy memberships_select_own_or_org_admin on public.memberships
using (
  user_id = (select auth.uid())
  or organization_id in (select private.admin_organization_ids())
);

alter policy site_assignments_select_visible on public.site_assignments
using (
  employee_id in (select private.visible_employee_ids())
  or organization_id in (select private.admin_organization_ids())
  or (
    membership_id is not null
    and membership_id = (private.current_membership(organization_id)).id
  )
);
