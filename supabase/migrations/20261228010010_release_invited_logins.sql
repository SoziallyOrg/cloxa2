-- Retention also removes the login of someone who was invited but never joined.
--
-- Closing an invitation clears employees.user_id, so _scrub_employee_identity never saw
-- that login and it stayed for good. It now also releases the logins linked through the
-- person's own invitations, never one that still has a membership anywhere.
--
-- Body copied from 20261211013700_anonymise_organization.sql; only the commented parts
-- are new. anonymise_organization is unaffected: it clears invitations.user_id first and
-- releases those logins itself. Signature and privileges are unchanged.

create or replace function private._scrub_employee_identity(p_employee_id uuid, p_left_at date default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_user_id uuid;
  v_invited_users uuid[];
  v_invited_user uuid;
  v_deleted boolean;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id
  for update;

  if not found then
    return false;
  end if;

  v_user_id := v_employee.user_id;

  update public.employees as employee
  set display_name = 'Voormalig medewerker '
        || pg_catalog.encode(extensions.gen_random_bytes(3), 'hex'),
      employee_code = null,
      user_id = null,
      active = false,
      left_at = coalesce(employee.left_at, p_left_at),
      anonymised_at = pg_catalog.clock_timestamp()
  where employee.id = v_employee.id;

  perform pg_catalog.set_config('cloxa.anonymising', 'on', true);
  update public.correction_requests as request
  set reason = null,
      decision_note = null
  where request.organization_id = v_employee.organization_id
    and request.employee_id = v_employee.id
    and (request.reason is not null or request.decision_note is not null);
  perform pg_catalog.set_config('cloxa.anonymising', '', true);

  delete from public.employee_pins as pin
  where pin.organization_id = v_employee.organization_id
    and pin.employee_id = v_employee.id;

  -- Closing an invitation clears employees.user_id, so the login of someone who never
  -- joined is only known here. Read before the link goes.
  select coalesce(pg_catalog.array_agg(distinct invitation.user_id), '{}'::uuid[])
  into v_invited_users
  from public.invitations as invitation
  where invitation.organization_id = v_employee.organization_id
    and invitation.employee_id = v_employee.id
    and invitation.user_id is not null
    and invitation.user_id is distinct from v_user_id;

  update public.invitations as invitation
  set status = 'anonymised',
      email = invitation.id::text || '@anoniem.invalid',
      user_id = null,
      membership_id = null
  where invitation.organization_id = v_employee.organization_id
    and invitation.employee_id = v_employee.id;

  v_deleted := private._release_login(v_employee.organization_id, v_user_id);

  -- An invited login may work by now, on another record here or elsewhere: with any
  -- membership left it is not touched (_release_login would remove the one in this
  -- organization). The row lock comes first, so a membership being added right now
  -- is seen (its foreign key check waits for the same row).
  foreach v_invited_user in array v_invited_users loop
    perform 1
    from auth.users as auth_user
    where auth_user.id = v_invited_user
    for update;

    if not exists (
      select 1
      from public.memberships as member
      where member.user_id = v_invited_user
    ) then
      v_deleted := private._release_login(v_employee.organization_id, v_invited_user) or v_deleted;
    end if;
  end loop;

  return v_deleted;
end;
$$;
