-- P45: a read-only question for the web app: "am I still privileged in this
-- organization?" (fresh MFA, a live session and an active owner/admin/manager
-- membership, exactly private.is_privileged). The /manage layout asks it once per
-- request so a manager whose session was revoked (sign out everywhere, MFA reset) is
-- signed out with a clear message instead of seeing an empty team.
--
-- Identity is auth.uid() and the membership rows inside is_privileged, never the
-- argument. Another organization's id, a random uuid or null all answer false.
-- Writes nothing, takes no locks.

create function public.rpc_am_privileged(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.is_privileged(p_organization_id), false);
$$;

comment on function public.rpc_am_privileged(uuid) is
  'Whether the caller is an active owner/admin/manager of the organization with fresh MFA and a live session (private.is_privileged). False otherwise.';

revoke all on function public.rpc_am_privileged(uuid) from public, anon, authenticated, service_role;
grant execute on function public.rpc_am_privileged(uuid) to authenticated;
