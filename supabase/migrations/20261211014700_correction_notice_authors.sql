-- Employee notice of manager corrections: who made the change (P47).
--
-- When a manager changes an employee's hours (correction_requests.origin =
-- 'manager', ADR 010) the employee sees an in-app notice with the day, the
-- reason and the manager's name. The employee already reads the request row
-- under RLS; the name sits in `employees`, which an employee may not read for
-- other people. This read-only function hands out exactly that name, and only
-- for the caller's own approved manager corrections. No table, no policy, no
-- write: nothing becomes visible to anyone else, and nothing is audited (it is
-- a read, like rpc_my_status).
--
-- - Identity comes from auth.uid(): the request must belong to an employee row
--   of the caller (active membership, like private.can_see_employee).
-- - A manager who changed their own record (an owner, self_decided) gives no
--   row: nobody is notified of their own action.
-- - An anonymised author, or a manager without an employee row (an admin),
--   yields a null name; the screen then says "je leidinggevende".
-- - At most 20 ids per call.

create function private.manager_correction_authors(p_ids uuid[])
returns table (correction_id uuid, author_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if p_ids is null or pg_catalog.cardinality(p_ids) > 20 then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  return query
  select request.id, author.display_name
  from public.correction_requests as request
  join public.employees as employee
    on employee.organization_id = request.organization_id
   and employee.id = request.employee_id
   and employee.user_id = v_user_id
  join public.memberships as membership
    on membership.organization_id = employee.organization_id
   and membership.user_id = v_user_id
   and membership.status = 'active'
  left join public.employees as author
    on author.organization_id = request.organization_id
   and author.user_id = request.requested_by
   and author.anonymised_at is null
  where request.id = any (p_ids)
    and request.origin = 'manager'
    and request.status = 'approved'
    and request.requested_by <> v_user_id;
end;
$$;

comment on function private.manager_correction_authors(uuid[]) is
  'The caller''s own approved manager corrections among p_ids (max 20) with the author''s display name (null when anonymised or without an employee row). Never the caller''s own actions.';

create function public.rpc_manager_correction_authors(p_ids uuid[])
returns table (correction_id uuid, author_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.manager_correction_authors(p_ids);
$$;

comment on function public.rpc_manager_correction_authors(uuid[]) is
  'Who changed the caller''s hours: author name per own approved manager correction (max 20 ids).';

revoke all on function private.manager_correction_authors(uuid[])
  from public, anon, authenticated, service_role;
revoke all on function public.rpc_manager_correction_authors(uuid[])
  from public, anon, authenticated, service_role;

grant execute on function public.rpc_manager_correction_authors(uuid[]) to authenticated;
