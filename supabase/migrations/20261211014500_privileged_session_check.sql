-- P45: privileged access ends when the session is revoked.
--
-- private.has_fresh_mfa only read JWT claims (aal, amr), so after "sign out
-- everywhere" or an MFA reset (both delete auth.sessions) an access token that was
-- already issued kept full manager/admin/owner access until it expired (jwt_expiry
-- is 3600). Now it also requires that the session named in the token's session_id
-- claim still exists in auth.sessions. A missing, non-string or malformed claim
-- fails closed (false, never an error): the uuid cast sits behind a regex guard.
--
-- The check is one primary-key probe on auth.sessions. authenticated has no access to
-- that table, so has_fresh_mfa becomes SECURITY DEFINER (search_path ''). It is still
-- granted to no API role: only the other (definer) helpers and RPC bodies call it.
-- The employee self-access path never calls it and is unchanged.
--
-- Employees are not affected: only privileged checks (is_privileged,
-- require_privileged, the manager/admin branch of can_see_employee) use this helper.
-- A privileged user whose session was revoked falls back to self-only visibility,
-- exactly like a stale MFA.
--
-- Bodies: has_fresh_mfa and can_see_employee are copied from
-- 20260928120100_access_helpers.sql, the only (and latest) definition of both. No
-- later migration redefines either, nor is_privileged / require_privileged. Only the
-- session check and the (select ...) wrapper changed. No locks are taken.

create or replace function private.has_fresh_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and exists (
      select 1
      from pg_catalog.jsonb_array_elements(
        case
          when pg_catalog.jsonb_typeof((select auth.jwt()) -> 'amr') = 'array'
            then (select auth.jwt()) -> 'amr'
          else '[]'::jsonb
        end
      ) as amr (entry)
      where case
        when pg_catalog.jsonb_typeof(amr.entry) <> 'object' then false
        when pg_catalog.jsonb_typeof(amr.entry -> 'timestamp') is distinct from 'number' then false
        else amr.entry ->> 'method' in ('totp', 'webauthn')
          and (amr.entry -> 'timestamp')::numeric
            between extract(epoch from pg_catalog.now()) - 12 * 3600
                and extract(epoch from pg_catalog.now()) + 300
      end
    )
    -- The login session must still exist and belong to the caller. The regex keeps a
    -- malformed claim from raising 22P02 in the cast: it simply matches no session.
    and exists (
      select 1
      from auth.sessions as login_session
      where login_session.user_id = (select auth.uid())
        and login_session.id = (
          case
            when (select auth.jwt() ->> 'session_id')
              ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then ((select auth.jwt()) ->> 'session_id')::uuid
          end
        )
    );
$$;

comment on function private.has_fresh_mfa() is
  'True only for aal2 JWTs whose totp/webauthn amr entry is at most 12 hours old and whose session_id still exists in auth.sessions for the caller (so sign-out everywhere and an MFA reset end privileged access at once).';

-- Same grants as before (create or replace keeps them); stated again on purpose.
revoke all on function private.has_fresh_mfa() from public, anon, authenticated, service_role;

create or replace function private.can_see_employee(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employees as employee
    join public.memberships as membership
      on membership.organization_id = employee.organization_id
     and membership.user_id = (select auth.uid())
     and membership.status = 'active'
    where employee.id = p_employee_id
      and (
        -- Self: no privilege needed.
        employee.user_id = membership.user_id
        or (
          -- (select ...): evaluated once per call (an InitPlan), not per joined row.
          (select private.has_fresh_mfa())
          and (
            membership.role in ('owner', 'admin')
            or (
              membership.role = 'manager'
              and exists (
                select 1
                from public.site_assignments as managed
                join public.site_assignments as assigned
                  on assigned.site_id = managed.site_id
                 and assigned.organization_id = managed.organization_id
                where managed.membership_id = membership.id
                  and assigned.employee_id = employee.id
              )
            )
          )
        )
      )
  );
$$;

comment on function private.can_see_employee(uuid) is
  'Employee: self. Manager (fresh MFA and a live session): employees on a managed site. Admin/owner (fresh MFA and a live session): whole org.';

revoke all on function private.can_see_employee(uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_see_employee(uuid) to authenticated;
