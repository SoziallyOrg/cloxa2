-- P49: final security review fixes.
--
-- 1. decide_correction (the grace window of 20261211014800): a leaver cannot close a
--    shift any more, so approving corrections for an inactive employee must leave the
--    clock state 'off' (else open_shift, everything rolled back). rpc_manager_correct
--    calls decide_correction, so it is covered. Active employees are unaffected.
-- 2. invite_member / invite_existing_employee: an admin may not invite an admin (owner
--    rule, ADR 014: admins switch employee <-> manager only; only the owner creates
--    admins). Same error as change_member_role: role_not_allowed.
--
-- Bodies are copied from 20261211014800_leaver_grace.sql (decide_correction),
-- 20261211011901_invite_suspended_message.sql (invite_member) and
-- 20261211012000_invite_existing_employee.sql (invite_existing_employee); only the
-- marked checks are new. Signatures and privileges are unchanged.

create or replace function private.decide_correction(p_id uuid, p_decision text, p_note text default null)
returns public.correction_requests
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_organization_id uuid;
  v_employee_id uuid;
  v_employee public.employees;
  v_membership public.memberships;
  v_self boolean;
  v_request public.correction_requests;
  v_item record;
  v_target public.clock_events;
  v_event public.clock_events;
  v_added jsonb := '[]'::jsonb;
  v_problem text;
  v_event_count integer := 0;
  v_last public.clock_events;
begin
  select request.organization_id, request.employee_id
  into v_organization_id, v_employee_id
  from public.correction_requests as request
  where request.id = p_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_organization_id);

  if not private.can_see_employee(v_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- Only an owner decides their own request (single-owner businesses); a
  -- manager or admin never does. Recorded as self_decided in the audit row.
  v_self := exists (
    select 1
    from public.employees as employee
    where employee.id = v_employee_id
      and employee.user_id = v_user_id
  );

  if v_self and v_membership.role <> 'owner' then
    raise exception using errcode = '42501', message = 'self_decision_not_allowed';
  end if;

  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '22023', message = 'invalid_decision';
  end if;

  if p_note is not null and (pg_catalog.btrim(p_note) = '' or pg_catalog.char_length(p_note) > 280) then
    raise exception using errcode = '22023', message = 'invalid_note';
  end if;

  -- Lock order: employee (1003) first; the clock chain (1002) and audit chain
  -- (1001) locks follow through the append triggers.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(v_employee_id::text));

  -- Then the employee row, FOR SHARE to commit: offboarding and anonymisation
  -- lock it FOR UPDATE, so neither can commit between these checks and the
  -- appended events. No path takes 1003 after an employees row lock.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = v_employee_id
  for share;

  if not found or v_employee.organization_id <> v_organization_id then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The self rule again, on the locked row (a login may have been linked).
  v_self := v_employee.user_id is not distinct from v_user_id;
  if v_self and v_membership.role <> 'owner' then
    raise exception using errcode = '42501', message = 'self_decision_not_allowed';
  end if;

  -- No events are appended for someone who left or was anonymised. A
  -- rejection appends nothing, so it stays possible.
  if p_decision = 'approved' and v_employee.anonymised_at is not null then
    raise exception using errcode = '22023', message = 'employee_anonymised';
  end if;

  -- Someone who left is correctable for a grace window, see the header.
  if p_decision = 'approved'
    and not v_employee.active
    and not private.leaver_grace_open(v_employee)
  then
    raise exception using errcode = '22023', message = 'employee_inactive';
  end if;

  select request.*
  into v_request
  from public.correction_requests as request
  where request.id = p_id
  for update;

  if v_request.status <> 'pending' then
    raise exception using errcode = '55000', message = 'correction_not_pending';
  end if;

  if p_decision = 'approved' then
    -- A leaver: nothing at or after the day after left_at, neither the events
    -- corrected nor the ones proposed (a no-op for active employees).
    perform private.assert_before_left_at(
      v_employee,
      array(
        select event.occurred_at
        from public.clock_events as event
        where event.id = any (v_request.target_event_ids)
        union all
        select (item.value ->> 'occurred_at')::timestamptz
        from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') as item (value)
      )
    );

    -- Targets must still be the employee's effective events.
    if (
      select pg_catalog.count(*)
      from public.clock_events as event
      where event.id = any (v_request.target_event_ids)
        and event.organization_id = v_request.organization_id
        and event.employee_id = v_request.employee_id
        and event.type <> 'void'
        and not exists (
          select 1
          from public.clock_events as superseding
          where superseding.supersedes_event_id = event.id
        )
    ) <> cardinality(v_request.target_event_ids) then
      raise exception using errcode = '55000', message = 'target_not_effective';
    end if;

    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') as item (value)
      where (item.value ->> 'occurred_at')::timestamptz > pg_catalog.clock_timestamp()
    ) then
      raise exception using errcode = '22023', message = 'proposed_time_in_future';
    end if;

    if v_request.kind = 'add' and exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') as item (value)
      join public.sites as site
        on site.id = (item.value ->> 'site_id')::uuid
      where not site.active
    ) then
      raise exception using errcode = '55000', message = 'site_inactive';
    end if;

    -- Events appended since the request may now share an instant.
    v_problem := private.proposed_times_problem(
      v_request.organization_id, v_request.employee_id, v_request.proposed -> 'events'
    );
    if v_problem is not null then
      raise exception using errcode = '22023', message = v_problem;
    end if;

    if v_request.kind = 'add' then
      v_added := v_request.proposed -> 'events';
    elsif v_request.kind = 'adjust' then
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'type', event.type,
        'occurred_at', item.value -> 'occurred_at'
      ) order by item.ordinal), '[]'::jsonb)
      into v_added
      from pg_catalog.jsonb_array_elements(v_request.proposed -> 'events') with ordinality as item (value, ordinal)
      join public.clock_events as event
        on event.id = (item.value ->> 'target_event_id')::uuid;
    end if;

    v_problem := private.correction_sequence_problem(
      v_request.organization_id, v_request.employee_id, v_request.target_event_ids, v_added
    );
    if v_problem is not null then
      raise exception using errcode = 'P0001', message = 'invalid_sequence', detail = v_problem;
    end if;

    -- Append. One row per event: add -> new event, adjust -> superseding
    -- event of the same type and site, remove -> void at the original time.
    for v_item in
      select
        case v_request.kind when 'add' then item.value ->> 'type' else null end as type,
        case v_request.kind when 'add' then (item.value ->> 'site_id')::uuid else null end as site_id,
        (item.value ->> 'occurred_at')::timestamptz as occurred_at,
        (item.value ->> 'target_event_id')::uuid as target_event_id
      from pg_catalog.jsonb_array_elements(
        case v_request.kind
          when 'remove' then (
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('target_event_id', target.id) order by target.ordinal)
            from pg_catalog.unnest(v_request.target_event_ids) with ordinality as target (id, ordinal)
          )
          else v_request.proposed -> 'events'
        end
      ) with ordinality as item (value, ordinal)
      order by item.ordinal
    loop
      if v_item.target_event_id is not null then
        select event.*
        into v_target
        from public.clock_events as event
        where event.id = v_item.target_event_id;
      end if;

      insert into public.clock_events (
        organization_id,
        site_id,
        employee_id,
        type,
        occurred_at,
        server_at,
        source,
        supersedes_event_id,
        correction_id,
        actor_user_id,
        idempotency_key
      )
      values (
        v_request.organization_id,
        case v_request.kind when 'add' then v_item.site_id else v_target.site_id end,
        v_request.employee_id,
        case v_request.kind when 'add' then v_item.type when 'adjust' then v_target.type else 'void' end,
        case v_request.kind when 'remove' then v_target.occurred_at else v_item.occurred_at end,
        pg_catalog.clock_timestamp(),
        'correction',
        case v_request.kind when 'add' then null else v_target.id end,
        v_request.id,
        v_user_id,
        gen_random_uuid()
      )
      returning * into v_event;

      perform private.write_audit(
        v_request.organization_id,
        'clock_event.recorded',
        'clock_event',
        v_event.id,
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'employee_id', v_event.employee_id,
          'site_id', v_event.site_id,
          'type', v_event.type,
          'source', 'correction',
          'correction_id', v_request.id,
          'supersedes_event_id', v_event.supersedes_event_id
        ))
      );

      v_event_count := v_event_count + 1;
    end loop;

    -- A leaver cannot close a shift any more (offboarding refuses an open shift for
    -- that reason), so the grace window must not leave one open: the state after
    -- the appended events must be 'off'. Raising rolls the appended events back.
    -- Active employees may end up with an open shift, as before.
    if not v_employee.active then
      v_last := private.last_effective_event(v_request.organization_id, v_request.employee_id);
      if v_last.id is not null and private.clock_state_after(v_last.type) <> 'off' then
        raise exception using errcode = '55000', message = 'open_shift';
      end if;
    end if;
  end if;

  update public.correction_requests as request
  set status = p_decision,
      decided_by = v_user_id,
      decided_at = pg_catalog.clock_timestamp(),
      decision_note = p_note
  where request.id = p_id
  returning * into v_request;

  perform private.write_audit(
    v_request.organization_id,
    'correction_request.' || p_decision,
    'correction_request',
    v_request.id,
    pg_catalog.jsonb_build_object(
      'employee_id', v_request.employee_id,
      'kind', v_request.kind,
      'event_count', v_event_count,
      'self_decided', v_self,
      'origin', v_request.origin
    )
  );

  return v_request;
end;
$$;

create or replace function private.invite_member(
  p_org uuid,
  p_email text,
  p_role text,
  p_display_name text,
  p_site_ids uuid[],
  p_employee_code text default null,
  p_statute text default 'other',
  p_language text default 'nl-BE'
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_membership public.memberships;
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_site_ids uuid[] := coalesce(p_site_ids, '{}');
  v_expired public.invitations;
  v_employee_id uuid;
  v_invitation_id uuid;
  v_member_status text;
begin
  v_membership := private.require_privileged(p_org);

  if p_role is null or p_role not in ('admin', 'manager', 'employee') then
    raise exception using errcode = '22023', message = 'invalid_role';
  end if;

  -- Managers invite employees only; an admin invites employees and managers (never
  -- an admin: only the owner creates admins, as in change_member_role).
  if (v_membership.role = 'manager' and p_role <> 'employee')
    or (v_membership.role = 'admin' and p_role = 'admin')
  then
    raise exception using errcode = '42501', message = 'role_not_allowed';
  end if;

  if v_email is null
    or pg_catalog.char_length(v_email) > 254
    or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;

  if p_display_name is null
    or pg_catalog.btrim(p_display_name) = ''
    or pg_catalog.char_length(p_display_name) > 200
    or (p_employee_code is not null and (pg_catalog.btrim(p_employee_code) = '' or pg_catalog.char_length(p_employee_code) > 64))
    or not private.is_valid_statute(p_statute)
    or p_language is null
    or p_language !~ '^[a-z]{2}(-[A-Z]{2})?$'
    or cardinality(v_site_ids) > 50
    or array_position(v_site_ids, null) is not null
  then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- At most 60 invitations per actor per hour (not serialised: concurrent calls
  -- by one actor may pass a few more).
  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.audit_log as recent
      where recent.organization_id = p_org
        and recent.actor_user_id = (select auth.uid())
        and recent.action = 'member.invited'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'invite_rate_limited';
  end if;

  select pg_catalog.array_agg(distinct site.id order by site.id)
  into v_site_ids
  from pg_catalog.unnest(v_site_ids) as requested (site_id)
  join public.sites as site
    on site.id = requested.site_id
   and site.organization_id = p_org
   and site.active;

  v_site_ids := coalesce(v_site_ids, '{}');

  if cardinality(v_site_ids) <> (
    select pg_catalog.count(distinct requested.site_id)
    from pg_catalog.unnest(coalesce(p_site_ids, '{}')) as requested (site_id)
  ) then
    raise exception using errcode = '22023', message = 'invalid_site';
  end if;

  -- A manager places people only on sites they manage, and on at least one,
  -- so the new employee is inside their own scope.
  if v_membership.role = 'manager' and (
    cardinality(v_site_ids) = 0
    or exists (
      select 1
      from pg_catalog.unnest(v_site_ids) as requested (site_id)
      where not exists (
        select 1
        from public.site_assignments as managed
        where managed.organization_id = p_org
          and managed.membership_id = v_membership.id
          and managed.site_id = requested.site_id
      )
    )
  ) then
    raise exception using errcode = '42501', message = 'site_not_managed';
  end if;

  -- An expired open invitation no longer blocks a new one: close it first
  -- (this also removes its never-activated membership).
  for v_expired in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = p_org
      and invitation.email = v_email
      and invitation.status in ('pending', 'linked')
      and invitation.expires_at <= pg_catalog.clock_timestamp()
    for update
  loop
    perform private.close_invitation(v_expired, 'expired');
  end loop;

  select member.status
  into v_member_status
  from public.memberships as member
  join auth.users as auth_user
    on auth_user.id = member.user_id
  where member.organization_id = p_org
    and pg_catalog.lower(auth_user.email) = v_email;

  if found then
    -- Someone who left is still a member (suspended): say so, so the inviter
    -- knows to use "Terug in dienst". Still refused: no re-invite of leavers.
    raise exception using errcode = '23505',
      message = case when v_member_status = 'suspended' then 'already_member_suspended' else 'already_member' end;
  end if;

  if exists (
    select 1
    from public.invitations as open_invitation
    where open_invitation.organization_id = p_org
      and open_invitation.email = v_email
      and open_invitation.status in ('pending', 'linked')
  ) then
    raise exception using errcode = '23505', message = 'already_invited';
  end if;

  insert into public.employees (organization_id, display_name, employee_code, statute, language)
  values (
    p_org,
    pg_catalog.btrim(p_display_name),
    nullif(pg_catalog.btrim(p_employee_code), ''),
    p_statute,
    p_language
  )
  returning id into v_employee_id;

  insert into public.site_assignments (organization_id, site_id, employee_id)
  select p_org, requested.site_id, v_employee_id
  from pg_catalog.unnest(v_site_ids) as requested (site_id);

  insert into public.invitations (organization_id, email, role, employee_id, site_ids, invited_by)
  values (p_org, v_email, p_role, v_employee_id, v_site_ids, (select auth.uid()))
  returning id into v_invitation_id;

  perform private.write_audit(
    p_org,
    'member.invited',
    'invitation',
    v_invitation_id,
    pg_catalog.jsonb_build_object(
      'employee_id', v_employee_id,
      'role', p_role,
      'site_ids', pg_catalog.to_jsonb(v_site_ids)
    )
  );

  return v_invitation_id;
end;
$$;

create or replace function private.invite_existing_employee(
  p_employee_id uuid,
  p_email text,
  p_role text default 'employee'
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_employee public.employees;
  v_membership public.memberships;
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_site_ids uuid[];
  v_expired public.invitations;
  v_closing public.invitations;
  v_member_status text;
  v_invitation_id uuid;
begin
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  -- Unknown, another organization's or not visible: all the same answer.
  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  v_membership := private.require_privileged(v_employee.organization_id);

  if not private.can_see_employee(p_employee_id) then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if p_role is null or p_role not in ('admin', 'manager', 'employee') then
    raise exception using errcode = '22023', message = 'invalid_role';
  end if;

  -- Managers invite employees only; an admin invites employees and managers (never
  -- an admin: only the owner creates admins, as in change_member_role).
  if (v_membership.role = 'manager' and p_role <> 'employee')
    or (v_membership.role = 'admin' and p_role = 'admin')
  then
    raise exception using errcode = '42501', message = 'role_not_allowed';
  end if;

  if v_email is null
    or pg_catalog.char_length(v_email) > 254
    or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;

  -- At most 60 invitations per actor per hour, counted with invite_member
  -- (not serialised: concurrent calls by one actor may pass a few more).
  if (
    select pg_catalog.count(*)
    from (
      select 1
      from public.audit_log as recent
      where recent.organization_id = v_employee.organization_id
        and recent.actor_user_id = (select auth.uid())
        and recent.action = 'member.invited'
        and recent.created_at > pg_catalog.clock_timestamp() - interval '1 hour'
      limit 60
    ) as capped
  ) >= 60 then
    raise exception using errcode = '54000', message = 'invite_rate_limited';
  end if;

  -- Per-employee lock first (order 1003 -> 1002 -> 1001), then read the record
  -- again: two invitations for one person, or an invitation racing a clock event
  -- or an offboarding, are serialised.
  perform pg_catalog.pg_advisory_xact_lock(1003, pg_catalog.hashtext(p_employee_id::text));

  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  if not found then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  if v_employee.anonymised_at is not null then
    raise exception using errcode = '22023', message = 'employee_anonymised';
  end if;
  if v_employee.left_at is not null then
    raise exception using errcode = '55000', message = 'employee_left';
  end if;
  if not v_employee.active then
    raise exception using errcode = '22023', message = 'employee_inactive';
  end if;

  -- An expired open invitation of this person no longer blocks a new one: close
  -- it first (this also unlinks a login nobody accepted). We take the record
  -- over, so that closing must not take the person out of service either.
  for v_expired in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = v_employee.organization_id
      and invitation.employee_id = p_employee_id
      and invitation.status in ('pending', 'linked')
      and invitation.expires_at <= pg_catalog.clock_timestamp()
    for update
  loop
    update public.invitations as invitation
    set for_existing_employee = true
    where invitation.id = v_expired.id
    returning invitation.* into v_closing;

    perform private.close_invitation(v_closing, 'expired');
  end loop;

  -- The same for an expired invitation of this e-mail address (someone else's
  -- record: closing it works as it always did).
  for v_expired in
    select invitation.*
    from public.invitations as invitation
    where invitation.organization_id = v_employee.organization_id
      and invitation.email = v_email
      and invitation.status in ('pending', 'linked')
      and invitation.expires_at <= pg_catalog.clock_timestamp()
    for update
  loop
    perform private.close_invitation(v_expired, 'expired');
  end loop;

  -- Closing may have unlinked a login nobody accepted: read the record again.
  select employee.*
  into v_employee
  from public.employees as employee
  where employee.id = p_employee_id;

  -- Never a record that has a login: no second login, no taking over someone's record.
  if v_employee.user_id is not null then
    raise exception using errcode = '55000', message = 'employee_has_login';
  end if;

  if exists (
    select 1
    from public.invitations as open_invitation
    where open_invitation.organization_id = v_employee.organization_id
      and open_invitation.employee_id = p_employee_id
      and open_invitation.status in ('pending', 'linked')
  ) then
    raise exception using errcode = '23505', message = 'employee_already_invited';
  end if;

  select member.status
  into v_member_status
  from public.memberships as member
  join auth.users as auth_user
    on auth_user.id = member.user_id
  where member.organization_id = v_employee.organization_id
    and pg_catalog.lower(auth_user.email) = v_email;

  if found then
    -- Someone who left is still a member (suspended): say so, so the inviter
    -- knows to use "Terug in dienst". Still refused: no re-invite of leavers.
    raise exception using errcode = '23505',
      message = case when v_member_status = 'suspended' then 'already_member_suspended' else 'already_member' end;
  end if;

  if exists (
    select 1
    from public.invitations as open_invitation
    where open_invitation.organization_id = v_employee.organization_id
      and open_invitation.email = v_email
      and open_invitation.status in ('pending', 'linked')
  ) then
    raise exception using errcode = '23505', message = 'already_invited';
  end if;

  -- The record's own active sites (a manager invitation manages them).
  select coalesce(pg_catalog.array_agg(assigned.site_id order by assigned.site_id), '{}')
  into v_site_ids
  from public.site_assignments as assigned
  join public.sites as site
    on site.id = assigned.site_id
   and site.organization_id = assigned.organization_id
   and site.active
  where assigned.organization_id = v_employee.organization_id
    and assigned.employee_id = p_employee_id;

  insert into public.invitations (
    organization_id, email, role, employee_id, site_ids, invited_by, for_existing_employee
  )
  values (
    v_employee.organization_id, v_email, p_role, p_employee_id, v_site_ids,
    (select auth.uid()), true
  )
  returning id into v_invitation_id;

  perform private.write_audit(
    v_employee.organization_id,
    'member.invited',
    'invitation',
    v_invitation_id,
    pg_catalog.jsonb_build_object(
      'employee_id', p_employee_id,
      'role', p_role,
      'site_ids', pg_catalog.to_jsonb(v_site_ids),
      'existing', true
    )
  );

  return v_invitation_id;
end;
$$;
