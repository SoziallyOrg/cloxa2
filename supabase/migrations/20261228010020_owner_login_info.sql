-- Operator: who owns an organization and did they ever log in (`pnpm ops resend-owner`).
--
-- service_role only. The operator CLI shows it before sending the owner a fresh
-- invitation mail, and refuses when the owner has logged in before (they ask for a code
-- on the login page themselves) or the organization is closed.

create function public.rpc_admin_owner_login_info(p_org uuid)
returns table (
  organization_id uuid,
  name text,
  closed_at timestamptz,
  user_id uuid,
  email text,
  email_confirmed boolean,
  last_sign_in_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    organization.id,
    organization.name,
    organization.closed_at,
    auth_user.id,
    auth_user.email::text,
    auth_user.email_confirmed_at is not null,
    auth_user.last_sign_in_at
  from public.organizations as organization
  join public.memberships as member
    on member.organization_id = organization.id
   and member.role = 'owner'
   and member.status = 'active'
  join auth.users as auth_user
    on auth_user.id = member.user_id
   and auth_user.deleted_at is null
  where organization.id = p_org
  order by member.created_at, member.id;
$$;

comment on function public.rpc_admin_owner_login_info(uuid) is
  'service_role only: the active owner(s) of an organization with their e-mail and last sign-in. No row for an unknown id.';

revoke all on function public.rpc_admin_owner_login_info(uuid) from public, anon, authenticated, service_role;
grant execute on function public.rpc_admin_owner_login_info(uuid) to service_role;
