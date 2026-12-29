-- A kiosk shows only the names until the owner chooses more (owner decision 2026-12-29,
-- ADR 019): customers can stand in front of it. Who is working is one press away in the
-- settings of the tablet.
--
-- Tablets that exist get it too: the column came with 20261227000100, in the same release,
-- so nobody has chosen anything yet. A choice made meanwhile is in the log and is kept.

alter table public.kiosk_devices alter column roster_view set default 'names';

update public.kiosk_devices as device
set roster_view = 'names'
where device.roster_view = 'status'
  -- A closed organization takes no writes, and its tablets show nothing any more.
  and exists (
    select 1
    from public.organizations as organization
    where organization.id = device.organization_id
      and organization.closed_at is null
  )
  and not exists (
    select 1
    from public.audit_log as entry
    where entry.organization_id = device.organization_id
      and entry.action = 'kiosk.display_changed'
      and entry.entity_id = device.id
  );
