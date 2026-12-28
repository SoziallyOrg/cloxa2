-- One person's data file (rpc_subject_export, rpc_my_data_export) also holds what
-- 20261228040000 and 20261228040001 added: the days somebody was out of service in between
-- (away_periods, as a text like {[2026-07-01,2026-09-01)}) and whether a schedule version is
-- for one day only (day_change). New keys in the same format: nothing else moves.
--
-- Body from 20261003100000_manager_corrections.sql. Signature and privileges are unchanged.

create or replace function private.subject_document(p_employee_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_membership_ids uuid[];
  v_correction_ids uuid[];
  v_invitation_ids uuid[];
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  select coalesce(pg_catalog.array_agg(member.id), '{}')
  into v_membership_ids
  from public.memberships as member
  where member.organization_id = v_employee.organization_id
    and member.user_id = v_employee.user_id;

  select coalesce(pg_catalog.array_agg(request.id), '{}')
  into v_correction_ids
  from public.correction_requests as request
  where request.organization_id = v_employee.organization_id
    and request.employee_id = v_employee.id;

  select coalesce(pg_catalog.array_agg(invitation.id), '{}')
  into v_invitation_ids
  from public.invitations as invitation
  where invitation.organization_id = v_employee.organization_id
    and invitation.employee_id = v_employee.id;

  return pg_catalog.jsonb_build_object(
    'format', 'cloxa.subject_export.v1',
    'generated_at', pg_catalog.clock_timestamp(),
    'organization', (
      select pg_catalog.jsonb_build_object('id', organization.id, 'name', organization.name)
      from public.organizations as organization
      where organization.id = v_employee.organization_id
    ),
    'employee', pg_catalog.jsonb_build_object(
      'id', v_employee.id,
      'user_id', v_employee.user_id,
      'display_name', v_employee.display_name,
      'employee_code', v_employee.employee_code,
      'statute', v_employee.statute,
      'language', v_employee.language,
      'active', v_employee.active,
      'left_at', v_employee.left_at,
      'away_periods', pg_catalog.to_jsonb(v_employee.away_periods),
      'anonymised_at', v_employee.anonymised_at,
      'created_at', v_employee.created_at,
      'updated_at', v_employee.updated_at
    ),
    'memberships', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', member.id, 'role', member.role, 'status', member.status,
        'created_at', member.created_at, 'updated_at', member.updated_at
      ) order by member.created_at)
      from public.memberships as member
      where member.id = any (v_membership_ids)
    ), '[]'::jsonb),
    'site_assignments', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'site_id', assignment.site_id,
        'site_name', site.name,
        'as', case when assignment.employee_id is not null then 'employee' else 'manager' end,
        'created_at', assignment.created_at
      ) order by assignment.created_at)
      from public.site_assignments as assignment
      join public.sites as site
        on site.organization_id = assignment.organization_id
       and site.id = assignment.site_id
      where assignment.organization_id = v_employee.organization_id
        and (assignment.employee_id = v_employee.id or assignment.membership_id = any (v_membership_ids))
    ), '[]'::jsonb),
    'schedules', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', schedule.id, 'version', schedule.version, 'valid_from', schedule.valid_from,
        'pattern', schedule.pattern, 'day_change', schedule.day_change, 'notified_at', schedule.notified_at,
        'created_by', schedule.created_by, 'created_at', schedule.created_at
      ) order by schedule.version)
      from public.schedules as schedule
      where schedule.organization_id = v_employee.organization_id
        and schedule.employee_id = v_employee.id
    ), '[]'::jsonb),
    'clock_events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', event.id, 'site_id', event.site_id, 'type', event.type,
        'occurred_at', event.occurred_at, 'server_at', event.server_at,
        'client_captured_at', event.client_captured_at, 'source', event.source,
        'offline', event.offline, 'device_id', event.device_id, 'geo', event.geo,
        'work_location', event.work_location,
        'supersedes_event_id', event.supersedes_event_id, 'correction_id', event.correction_id,
        'actor_user_id', event.actor_user_id,
        'effective', not exists (
          select 1
          from public.clock_events as later
          where later.supersedes_event_id = event.id
        )
      ) order by event.occurred_at, event.server_at)
      from public.clock_events as event
      where event.organization_id = v_employee.organization_id
        and event.employee_id = v_employee.id
    ), '[]'::jsonb),
    'correction_requests', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', request.id, 'kind', request.kind, 'status', request.status,
        'target_event_ids', pg_catalog.to_jsonb(request.target_event_ids),
        'proposed', request.proposed, 'reason', request.reason,
        'requested_by', request.requested_by, 'created_at', request.created_at,
        'decided_by', request.decided_by, 'decided_at', request.decided_at,
        'decision_note', request.decision_note, 'offline', request.offline,
        'offline_reason', request.offline_reason, 'origin', request.origin
      ) order by request.created_at)
      from public.correction_requests as request
      where request.id = any (v_correction_ids)
    ), '[]'::jsonb),
    'invitations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', invitation.id, 'email', invitation.email, 'role', invitation.role,
        'status', invitation.status, 'invited_by', invitation.invited_by,
        'created_at', invitation.created_at, 'expires_at', invitation.expires_at
      ) order by invitation.created_at)
      from public.invitations as invitation
      where invitation.id = any (v_invitation_ids)
    ), '[]'::jsonb),
    'pin', (
      select pg_catalog.jsonb_build_object('set_at', pin.set_at, 'set_by', pin.set_by)
      from public.employee_pins as pin
      where pin.organization_id = v_employee.organization_id
        and pin.employee_id = v_employee.id
    ),
    'module_data', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'module', module_data.module, 'data', module_data.data,
        'updated_by', module_data.updated_by, 'updated_at', module_data.updated_at
      ) order by module_data.module)
      from public.employee_module_data as module_data
      where module_data.organization_id = v_employee.organization_id
        and module_data.employee_id = v_employee.id
    ), '[]'::jsonb),
    'audit_log', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', log.id, 'created_at', log.created_at, 'actor_user_id', log.actor_user_id,
        'action', log.action, 'entity', log.entity, 'entity_id', log.entity_id,
        'metadata', log.metadata
      ) order by log.created_at)
      from public.audit_log as log
      where log.organization_id = v_employee.organization_id
        and (
          (v_employee.user_id is not null and log.actor_user_id = v_employee.user_id)
          or log.entity_id = v_employee.id
          or log.entity_id = any (v_membership_ids)
          or log.entity_id = any (v_correction_ids)
          or log.entity_id = any (v_invitation_ids)
          or log.metadata ->> 'employee_id' = v_employee.id::text
        )
    ), '[]'::jsonb)
  );
end;
$$;
