-- Correction history in the signed export (ADR 011, format cloxa.export.v2).
--
-- v1 exports carry an `edited` flag only. v2 adds a `corrections` section: every
-- approved or rejected correction request that touches the period, with who
-- asked, who decided, why, and the original and new events. v1 stays valid:
-- stored v1 rows are never rewritten and the verifier keeps accepting them.
--
-- Parts:
--   1. exports.format_version may be v1 or v2.
--   2. rpc_export_corrections: the one read of the history (privileged, fresh
--      MFA, in the export's site scope, only employees the caller can see).
--      SECURITY DEFINER because requester and decider names and roles live in
--      rows the caller's own RLS does not show (a manager does not see the
--      owner's employee row). It returns names and roles, never e-mail.
--   3. create_export accepts v2: the same header and row checks as v1 plus the
--      shape of `corrections`, a database check of every listed correction (it
--      exists in this organization, for this employee, with this kind, origin and
--      decision; the caller sees the employee; every event and site belongs to
--      the organization) and that shift references point at listed corrections.
--   4. record_export_download: two more audited formats for v2 exports,
--      corrections_csv and manifest.
--
-- Hash-chain bytes of clock_events and audit_log are not touched.

-- 1. Format versions ------------------------------------------------------------------------------

alter table public.exports drop constraint exports_format_version_check;
alter table public.exports
  add constraint exports_format_version_check
    check (format_version in ('cloxa.export.v1', 'cloxa.export.v2'));

-- 2. rpc_export_corrections -----------------------------------------------------------------------

-- ISO 8601 UTC with milliseconds, the spelling the export content uses.
create function private.export_instant(p_at timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

-- Approved and rejected correction requests of employees the caller can see,
-- that touch [p_window_start, p_window_end) and, with p_site_ids, a site in that
-- list. "Touch": an original event, a resulting event or a proposed time lies in
-- the window. Pending and withdrawn requests are not history of the hours: they
-- changed nothing and have no decision. Reason and decision note are null for
-- an anonymised employee, whatever the row says. With p_cutoff only requests
-- decided by then whose appended events were all recorded by then (the caller
-- cuts its clock_events reads at the same instant), before the cap is applied.
-- At most p_max (cap 5000) rows, otherwise too_many_corrections; ordered by
-- request time, then id.
create function private.export_corrections(
  p_org uuid,
  p_window_start timestamptz,
  p_window_end timestamptz,
  p_site_ids uuid[],
  p_max integer default 5000,
  p_cutoff timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_max integer := greatest(1, least(coalesce(p_max, 5000), 5000));
  v_items jsonb;
  v_count bigint;
begin
  perform private.require_privileged(p_org);

  -- Like create_export: a site list is sorted-or-not but never empty or holey.
  if p_site_ids is not null and (
    pg_catalog.cardinality(p_site_ids) = 0
    or pg_catalog.array_position(p_site_ids, null) is not null
  ) then
    raise exception using errcode = '22023', message = 'invalid_sites';
  end if;

  -- A 62-day period plus the 48-hour look-ahead of shifts that end later.
  if p_window_start is null
    or p_window_end is null
    or p_window_end <= p_window_start
    or p_window_end - p_window_start > interval '70 days'
  then
    raise exception using errcode = '22023', message = 'invalid_period';
  end if;

  if not private.export_scope_ok(p_org, p_site_ids) then
    raise exception using errcode = '42501', message = 'site_not_visible';
  end if;

  select
    coalesce(pg_catalog.jsonb_agg(picked.item order by picked.created_at, picked.id), '[]'::jsonb),
    pg_catalog.count(*)
  into v_items, v_count
  from (
    select
      request.id,
      request.created_at,
      pg_catalog.jsonb_build_object(
        'id', request.id,
        'employee_id', request.employee_id,
        'kind', request.kind,
        'origin', request.origin,
        'status', request.status,
        'requested_at', private.export_instant(request.created_at),
        'requested_by', pg_catalog.jsonb_build_object(
          'name', (
            select actor.display_name
            from public.employees as actor
            where actor.organization_id = p_org
              and actor.user_id = request.requested_by
          ),
          'role', (
            select member.role
            from public.memberships as member
            where member.organization_id = p_org
              and member.user_id = request.requested_by
          )
        ),
        'reason', case when subject.anonymised_at is null then request.reason end,
        'decided_at', private.export_instant(request.decided_at),
        'decided_by', pg_catalog.jsonb_build_object(
          'name', (
            select actor.display_name
            from public.employees as actor
            where actor.organization_id = p_org
              and actor.user_id = request.decided_by
          ),
          'role', (
            select member.role
            from public.memberships as member
            where member.organization_id = p_org
              and member.user_id = request.decided_by
          )
        ),
        'decision_note', case when subject.anonymised_at is null then request.decision_note end,
        'originals', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'id', original.id,
              'type', original.type,
              'occurred_at', private.export_instant(original.occurred_at),
              'site_id', original.site_id
            )
            order by target.ordinal
          )
          from pg_catalog.unnest(request.target_event_ids) with ordinality as target (id, ordinal)
          join public.clock_events as original
            on original.id = target.id
           and original.organization_id = p_org
           and original.employee_id = request.employee_id
        ), '[]'::jsonb),
        'results', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'id', result.id,
              'type', result.type,
              'occurred_at', private.export_instant(result.occurred_at),
              'site_id', result.site_id,
              'supersedes_event_id', result.supersedes_event_id
            )
            order by result.occurred_at, result.id
          )
          from public.clock_events as result
          where result.organization_id = p_org
            and result.correction_id = request.id
        ), '[]'::jsonb),
        'proposed', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'target_event_id', item.value ->> 'target_event_id',
              'type', item.value ->> 'type',
              'site_id', item.value ->> 'site_id',
              'occurred_at', private.export_instant((item.value ->> 'occurred_at')::timestamptz)
            )
            order by item.ordinal
          )
          from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(request.proposed -> 'events') = 'array' then request.proposed -> 'events' else '[]'::jsonb end)
            with ordinality as item (value, ordinal)
        ), '[]'::jsonb)
      ) as item
    from public.correction_requests as request
    join public.employees as subject
      on subject.organization_id = request.organization_id
     and subject.id = request.employee_id
    where request.organization_id = p_org
      and request.status in ('approved', 'rejected')
      -- A request is made after the moment it is about, and at most
      -- correction_max_age_days (365) later.
      and request.created_at >= p_window_start
      and request.created_at < p_window_end + interval '366 days'
      and (
        p_cutoff is null
        or (
          request.decided_at <= p_cutoff
          and not exists (
            select 1
            from public.clock_events as late
            where late.organization_id = p_org
              and late.correction_id = request.id
              and late.server_at > p_cutoff
          )
        )
      )
      and exists (
        select 1
        from (
          select event.occurred_at, event.site_id
          from public.clock_events as event
          where event.organization_id = p_org
            and event.employee_id = request.employee_id
            and (event.id = any (request.target_event_ids) or event.correction_id = request.id)
          union all
          select
            (item.value ->> 'occurred_at')::timestamptz,
            coalesce((item.value ->> 'site_id')::uuid, target.site_id)
          from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(request.proposed -> 'events') = 'array' then request.proposed -> 'events' else '[]'::jsonb end)
            as item (value)
          left join public.clock_events as target
            on target.id = (item.value ->> 'target_event_id')::uuid
           and target.organization_id = p_org
           and target.employee_id = request.employee_id
        ) as touch
        where touch.occurred_at >= p_window_start
          and touch.occurred_at < p_window_end
          and (p_site_ids is null or touch.site_id = any (p_site_ids))
      )
      and private.can_see_employee(request.employee_id)
    order by request.created_at, request.id
    limit v_max + 1
  ) as picked;

  if v_count > v_max then
    raise exception using errcode = '54000', message = 'too_many_corrections';
  end if;

  return v_items;
end;
$$;

create function public.rpc_export_corrections(
  p_org uuid,
  p_window_start timestamptz,
  p_window_end timestamptz,
  p_site_ids uuid[],
  p_max integer default 5000,
  p_cutoff timestamptz default null
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.export_corrections(p_org, p_window_start, p_window_end, p_site_ids, p_max, p_cutoff);
$$;

comment on function public.rpc_export_corrections(uuid, timestamptz, timestamptz, uuid[], integer, timestamptz) is
  'Privileged (fresh MFA), in the export''s site scope: approved and rejected corrections touching the window, of employees the caller sees, with requester and decider name and role (no e-mail). Reason and note are null for anonymised employees.';

-- The two export rate limits (20 per user per hour, 100 per organization per
-- day), counted from the audit log. The caller decides whether it holds the
-- audit-chain lock.
create function private.export_rate_limited(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (
      select pg_catalog.count(*)
      from public.audit_log as log
      where log.action = 'export.created'
        and log.actor_user_id = (select auth.uid())
        and log.created_at > pg_catalog.now() - interval '1 hour'
    ) >= 20
    or (
      select pg_catalog.count(*)
      from public.audit_log as log
      where log.organization_id = p_org
        and log.action = 'export.created'
        and log.created_at > pg_catalog.now() - interval '1 day'
    ) >= 100;
$$;

-- 3. create_export accepts v2 ---------------------------------------------------------------------

create or replace function private.create_export(
  p_org uuid,
  p_period_from date,
  p_period_to date,
  p_site_ids uuid[],
  p_row_count integer,
  p_content text,
  p_signature bytea,
  p_signing_key_id text,
  p_interim_agency text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_v1 constant text := 'cloxa.export.v1';
  v_v2 constant text := 'cloxa.export.v2';
  v_top_keys constant text[] := array[
    'format_version', 'organization_id', 'created_by', 'generated_at', 'period', 'site_ids', 'rows',
    'modules', 'interim_agency', 'corrections'
  ];
  v_period_keys constant text[] := array['from', 'to', 'timezone'];
  v_row_keys constant text[] := array[
    'day', 'employee_id', 'employee_code', 'employee_name', 'shifts',
    'planned_ms', 'worked_net_ms', 'deviation_ms', 'edited', 'modules'
  ];
  v_shift_keys constant text[] := array[
    'site_id', 'site_name', 'start_utc', 'end_utc', 'start_local', 'end_local',
    'break_ms', 'gross_ms', 'net_ms', 'edited', 'open', 'overnight'
  ];
  v_shift_keys_v2 constant text[] := array[
    'site_id', 'site_name', 'start_utc', 'end_utc', 'start_local', 'end_local',
    'break_ms', 'gross_ms', 'net_ms', 'edited', 'open', 'overnight', 'correction_ids'
  ];
  v_correction_keys constant text[] := array[
    'id', 'employee_id', 'employee_code', 'employee_name', 'kind', 'origin',
    'requested_utc', 'requested_local', 'requested_by', 'reason',
    'decision', 'decided_utc', 'decided_local', 'decided_by', 'decision_note', 'changes'
  ];
  v_actor_keys constant text[] := array['name', 'role'];
  v_change_keys constant text[] := array['original', 'new'];
  v_event_keys constant text[] := array['id', 'type', 'occurred_utc', 'occurred_local', 'site_id', 'site_name'];
  v_content jsonb;
  v_modules jsonb;
  v_is_v2 boolean;
  v_corrections jsonb := '[]'::jsonb;
  v_correction_ids jsonb := '[]'::jsonb;
  v_from text;
  v_to text;
  v_id uuid;
begin
  perform private.require_privileged(p_org);

  if p_period_from is null
    or p_period_to is null
    or p_period_to < p_period_from
    or p_period_to - p_period_from > 61
  then
    raise exception using errcode = '22023', message = 'invalid_period';
  end if;

  -- Sorted, distinct and without nulls, so the stored scope and the signed
  -- content agree on one spelling.
  if p_site_ids is not null and (
    pg_catalog.array_position(p_site_ids, null) is not null
    or p_site_ids is distinct from (
      select pg_catalog.array_agg(distinct requested.site_id order by requested.site_id)
      from pg_catalog.unnest(p_site_ids) as requested (site_id)
    )
  ) then
    raise exception using errcode = '22023', message = 'invalid_sites';
  end if;

  if p_interim_agency is not null
    and (
      btrim(p_interim_agency) <> p_interim_agency
      or char_length(p_interim_agency) not between 1 and 200
      or p_interim_agency ~ '[\x01-\x1f\x7f]'
    )
  then
    raise exception using errcode = '22023', message = 'invalid_interim_agency';
  end if;

  if not private.export_scope_ok(p_org, p_site_ids) then
    raise exception using errcode = '42501', message = 'site_not_visible';
  end if;

  -- Cheap early refusal, before any JSON work. Not authoritative: the count is
  -- taken again under the chain lock just before the insert.
  if private.export_rate_limited(p_org) then
    raise exception using errcode = '54000', message = 'export_rate_limited';
  end if;

  -- Measured before parsing, so an oversized payload costs no JSON work.
  if p_content is null or octet_length(p_content) > 10485760 then
    raise exception using errcode = '22023', message = 'content_too_large';
  end if;

  if p_signature is null or octet_length(p_signature) <> 64 then
    raise exception using errcode = '22023', message = 'invalid_signature';
  end if;

  if p_signing_key_id is null or p_signing_key_id !~ '^[A-Za-z0-9._-]{1,64}$' then
    raise exception using errcode = '22023', message = 'invalid_signing_key_id';
  end if;

  begin
    v_content := p_content::jsonb;
  exception
    when others then
      raise exception using errcode = '22023', message = 'invalid_content';
  end;

  v_is_v2 := coalesce((v_content ->> 'format_version') = v_v2, false);

  v_from := pg_catalog.to_char(p_period_from, 'YYYY-MM-DD');
  v_to := pg_catalog.to_char(p_period_to, 'YYYY-MM-DD');

  -- The header must describe exactly this request, for this caller, and
  -- carry nothing else. `corrections` belongs to v2 and only to v2.
  if (case
    when pg_catalog.jsonb_typeof(v_content) is distinct from 'object' then true
    when not private.jsonb_keys_within(v_content, v_top_keys) then true
    when pg_catalog.jsonb_typeof(v_content -> 'period') is distinct from 'object' then true
    when not private.jsonb_keys_within(v_content -> 'period', v_period_keys) then true
    else (v_content ->> 'format_version') is null
      or (v_content ->> 'format_version') not in (v_v1, v_v2)
      or (v_content ->> 'organization_id') is distinct from p_org::text
      or (v_content ->> 'created_by') is distinct from (select auth.uid())::text
      or (v_content #>> '{period,from}') is distinct from v_from
      or (v_content #>> '{period,to}') is distinct from v_to
      or (v_content -> 'site_ids') is distinct from coalesce(pg_catalog.to_jsonb(p_site_ids), 'null'::jsonb)
      or pg_catalog.jsonb_typeof(v_content -> 'rows') is distinct from 'array'
      or (v_content -> 'interim_agency') is distinct from pg_catalog.to_jsonb(p_interim_agency)
      or (v_content ? 'corrections') is distinct from v_is_v2
  end) then
    raise exception using errcode = '22023', message = 'invalid_content';
  end if;

  -- Modules: absent, or a sorted list of distinct known modules. An agency
  -- export needs the interim module.
  v_modules := v_content -> 'modules';
  if (case
    when v_modules is null then p_interim_agency is not null
    when pg_catalog.jsonb_typeof(v_modules) <> 'array' then true
    when pg_catalog.jsonb_array_length(v_modules) = 0 then true
    when exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_modules) as module_entry (value)
      where pg_catalog.jsonb_typeof(module_entry.value) <> 'string'
        or not private.is_module_id(module_entry.value #>> '{}')
    ) then true
    else v_modules is distinct from (
        select pg_catalog.jsonb_agg(distinct module_entry.value order by module_entry.value)
        from pg_catalog.jsonb_array_elements(v_modules) as module_entry (value)
      )
      or (p_interim_agency is not null and not v_modules @> '["interim"]'::jsonb)
  end) then
    raise exception using errcode = '22023', message = 'invalid_content';
  end if;

  if p_row_count is null or pg_catalog.jsonb_array_length(v_content -> 'rows') <> p_row_count then
    raise exception using errcode = '22023', message = 'row_count_mismatch';
  end if;

  -- v2: the correction history ----------------------------------------------------------------
  if v_is_v2 then
    v_corrections := v_content -> 'corrections';

    if pg_catalog.jsonb_typeof(v_corrections) is distinct from 'array' then
      raise exception using errcode = '22023', message = 'invalid_content';
    end if;

    if pg_catalog.jsonb_array_length(v_corrections) > 5000 then
      raise exception using errcode = '54000', message = 'too_many_corrections';
    end if;

    -- Shape. CASE fixes the evaluation order, so a check never sees a value an
    -- earlier one rejected.
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value)
      where case
        when pg_catalog.jsonb_typeof(correction_entry.value) <> 'object' then true
        when not private.jsonb_keys_within(correction_entry.value, v_correction_keys) then true
        when pg_catalog.jsonb_typeof(correction_entry.value -> 'id') is distinct from 'string' then true
        when (correction_entry.value ->> 'id') !~ v_uuid then true
        when pg_catalog.jsonb_typeof(correction_entry.value -> 'employee_id') is distinct from 'string' then true
        when (correction_entry.value ->> 'employee_id') !~ v_uuid then true
        when (correction_entry.value ->> 'kind') is null
          or (correction_entry.value ->> 'kind') not in ('add', 'adjust', 'remove') then true
        when (correction_entry.value ->> 'origin') is null
          or (correction_entry.value ->> 'origin') not in ('employee', 'manager') then true
        when (correction_entry.value ->> 'decision') is null
          or (correction_entry.value ->> 'decision') not in ('approved', 'rejected') then true
        when pg_catalog.jsonb_typeof(correction_entry.value -> 'requested_by') is distinct from 'object' then true
        when not private.jsonb_keys_within(correction_entry.value -> 'requested_by', v_actor_keys) then true
        when pg_catalog.jsonb_typeof(correction_entry.value -> 'decided_by') is distinct from 'object' then true
        when not private.jsonb_keys_within(correction_entry.value -> 'decided_by', v_actor_keys) then true
        when pg_catalog.jsonb_typeof(correction_entry.value -> 'changes') is distinct from 'array' then true
        when pg_catalog.jsonb_array_length(correction_entry.value -> 'changes') > 20 then true
        else exists (
          select 1
          from pg_catalog.jsonb_array_elements(correction_entry.value -> 'changes') as change_entry (value)
          where case
            when pg_catalog.jsonb_typeof(change_entry.value) <> 'object' then true
            when not private.jsonb_keys_within(change_entry.value, v_change_keys) then true
            else exists (
              select 1
              from pg_catalog.jsonb_each(change_entry.value) as side (name, value)
              where case
                when pg_catalog.jsonb_typeof(side.value) = 'null' then false
                when pg_catalog.jsonb_typeof(side.value) <> 'object' then true
                when not private.jsonb_keys_within(side.value, v_event_keys) then true
                when pg_catalog.jsonb_typeof(side.value -> 'site_id') is distinct from 'string' then true
                when (side.value ->> 'site_id') !~ v_uuid then true
                when (side.value -> 'id') is not null
                  and pg_catalog.jsonb_typeof(side.value -> 'id') <> 'null'
                  and (
                    pg_catalog.jsonb_typeof(side.value -> 'id') <> 'string'
                    or (side.value ->> 'id') !~ v_uuid
                  ) then true
                else false
              end
            )
          end
        )
      end
    ) then
      raise exception using errcode = '22023', message = 'invalid_content';
    end if;

    if (
      select pg_catalog.count(*) <> pg_catalog.count(distinct (correction_entry.value ->> 'id'))
      from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value)
    ) then
      raise exception using errcode = '22023', message = 'invalid_content';
    end if;

    -- Every listed correction is a correction of this organization for an
    -- employee the caller sees; nothing of another tenant gets in.
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value)
      where not exists (
          select 1
          from public.correction_requests as request
          where request.id = (correction_entry.value ->> 'id')::uuid
            and request.organization_id = p_org
            and request.employee_id = (correction_entry.value ->> 'employee_id')::uuid
        )
        or not private.can_see_employee((correction_entry.value ->> 'employee_id')::uuid)
    ) then
      raise exception using errcode = '42501', message = 'row_not_visible';
    end if;

    -- And it says what the stored row says.
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value)
      where not exists (
        select 1
        from public.correction_requests as request
        where request.id = (correction_entry.value ->> 'id')::uuid
          and request.kind = (correction_entry.value ->> 'kind')
          and request.origin = (correction_entry.value ->> 'origin')
          and request.status = (correction_entry.value ->> 'decision')
      )
    ) then
      raise exception using errcode = '22023', message = 'invalid_content';
    end if;

    -- Event ids belong to this organization and this employee; sites to this
    -- organization; with a site list, every correction touches one of them.
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value)
      cross join lateral pg_catalog.jsonb_array_elements(correction_entry.value -> 'changes') as change_entry (value)
      cross join lateral (values (change_entry.value -> 'original'), (change_entry.value -> 'new')) as side (value)
      where pg_catalog.jsonb_typeof(side.value) = 'object'
        and (
          (
            pg_catalog.jsonb_typeof(side.value -> 'id') = 'string'
            and not exists (
              select 1
              from public.clock_events as event
              where event.id = (side.value ->> 'id')::uuid
                and event.organization_id = p_org
                and event.employee_id = (correction_entry.value ->> 'employee_id')::uuid
            )
          )
          or not exists (
            select 1
            from public.sites as site
            where site.organization_id = p_org
              and site.id = (side.value ->> 'site_id')::uuid
          )
        )
    ) then
      raise exception using errcode = '42501', message = 'row_not_visible';
    end if;

    if p_site_ids is not null and exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value)
      where not exists (
        select 1
        from pg_catalog.jsonb_array_elements(correction_entry.value -> 'changes') as change_entry (value)
        cross join lateral (values (change_entry.value -> 'original'), (change_entry.value -> 'new')) as side (value)
        where pg_catalog.jsonb_typeof(side.value) = 'object'
          and (side.value ->> 'site_id')::uuid = any (p_site_ids)
      )
    ) then
      raise exception using errcode = '42501', message = 'row_not_visible';
    end if;

    select coalesce(pg_catalog.jsonb_agg(correction_entry.value -> 'id'), '[]'::jsonb)
    into v_correction_ids
    from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value);
  end if;

  -- Row and shift shape. CASE fixes the evaluation order, so the checks after
  -- a failed one never see a malformed value.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(v_content -> 'rows') as row_entry (value)
    where case
      when pg_catalog.jsonb_typeof(row_entry.value) <> 'object' then true
      when not private.jsonb_keys_within(row_entry.value, v_row_keys) then true
      when pg_catalog.jsonb_typeof(row_entry.value -> 'employee_id') is distinct from 'string' then true
      when (row_entry.value ->> 'employee_id') !~ v_uuid then true
      when pg_catalog.jsonb_typeof(row_entry.value -> 'day') is distinct from 'string' then true
      when (row_entry.value ->> 'day') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then true
      when (row_entry.value ->> 'day') < v_from or (row_entry.value ->> 'day') > v_to then true
      when pg_catalog.jsonb_typeof(row_entry.value -> 'shifts') is distinct from 'array' then true
      -- Rows carry "modules" exactly when the header lists them.
      when (row_entry.value ? 'modules') is distinct from (v_modules is not null) then true
      when v_modules is not null
        and not private.is_export_modules_value(row_entry.value -> 'modules', v_modules)
        then true
      else exists (
        select 1
        from pg_catalog.jsonb_array_elements(row_entry.value -> 'shifts') as shift_entry (value)
        where case
          when pg_catalog.jsonb_typeof(shift_entry.value) <> 'object' then true
          when not private.jsonb_keys_within(
            shift_entry.value,
            case when v_is_v2 then v_shift_keys_v2 else v_shift_keys end
          ) then true
          when pg_catalog.jsonb_typeof(shift_entry.value -> 'site_id') is distinct from 'string' then true
          when (shift_entry.value ->> 'site_id') !~ v_uuid then true
          -- v2 shifts list the corrections that touched them, all of them listed above.
          when v_is_v2
            and pg_catalog.jsonb_typeof(shift_entry.value -> 'correction_ids') is distinct from 'array'
            then true
          else v_is_v2 and exists (
            select 1
            from pg_catalog.jsonb_array_elements(shift_entry.value -> 'correction_ids') as reference (value)
            where pg_catalog.jsonb_typeof(reference.value) <> 'string'
              or not (v_correction_ids ? (reference.value #>> '{}'))
          )
        end
      )
    end
  ) then
    raise exception using errcode = '22023', message = 'invalid_content';
  end if;

  -- One row per employee per day.
  if (
    select pg_catalog.count(*) <> pg_catalog.count(distinct (row_entry.value ->> 'employee_id', row_entry.value ->> 'day'))
    from pg_catalog.jsonb_array_elements(v_content -> 'rows') as row_entry (value)
  ) then
    raise exception using errcode = '22023', message = 'invalid_content';
  end if;

  -- Every row is a visible employee of this organization, and every shift is
  -- at a site inside the export scope. Shapes were checked above, so the
  -- casts are safe.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(v_content -> 'rows') as row_entry (value)
    where not exists (
        select 1
        from public.employees as employee
        where employee.id = (row_entry.value ->> 'employee_id')::uuid
          and employee.organization_id = p_org
      )
      or not private.can_see_employee((row_entry.value ->> 'employee_id')::uuid)
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(row_entry.value -> 'shifts') as shift_entry (value)
        where case
          when p_site_ids is null then not exists (
            select 1
            from public.sites as site
            where site.organization_id = p_org
              and site.id = (shift_entry.value ->> 'site_id')::uuid
          )
          else not ((shift_entry.value ->> 'site_id')::uuid = any (p_site_ids))
        end
      )
  ) then
    raise exception using errcode = '42501', message = 'row_not_visible';
  end if;

  -- An agency export holds only that agency's workers: interim statute,
  -- and that agency in their interim data. The listed corrections too.
  if p_interim_agency is not null and v_is_v2 and exists (
    select 1
    from pg_catalog.jsonb_array_elements(v_corrections) as correction_entry (value)
    where not exists (
      select 1
      from public.employee_module_data as module_data
      join public.employees as employee
        on employee.organization_id = module_data.organization_id
       and employee.id = module_data.employee_id
      where module_data.organization_id = p_org
        and module_data.employee_id = (correction_entry.value ->> 'employee_id')::uuid
        and module_data.module = 'interim'
        and employee.statute = 'interim'
        and (module_data.data ->> 'agency_name') = p_interim_agency
    )
  ) then
    raise exception using errcode = '42501', message = 'row_not_visible';
  end if;

  if p_interim_agency is not null and exists (
    select 1
    from pg_catalog.jsonb_array_elements(v_content -> 'rows') as row_entry (value)
    where not exists (
      select 1
      from public.employee_module_data as module_data
      join public.employees as employee
        on employee.organization_id = module_data.organization_id
       and employee.id = module_data.employee_id
      where module_data.organization_id = p_org
        and module_data.employee_id = (row_entry.value ->> 'employee_id')::uuid
        and module_data.module = 'interim'
        and employee.statute = 'interim'
        and (module_data.data ->> 'agency_name') = p_interim_agency
    )
  ) then
    raise exception using errcode = '42501', message = 'row_not_visible';
  end if;

  -- From here on only what must be consistent with the audit chain: serialize
  -- creations per organization (write_audit takes the same lock again), so two
  -- parallel requests cannot both pass the count. All validation above ran
  -- without holding it.
  perform pg_catalog.pg_advisory_xact_lock(1001, pg_catalog.hashtext(p_org::text));

  if private.export_rate_limited(p_org) then
    raise exception using errcode = '54000', message = 'export_rate_limited';
  end if;

  insert into public.exports (
    organization_id,
    site_ids,
    period_from,
    period_to,
    format_version,
    created_by,
    row_count,
    content_sha256,
    signature,
    signing_key_id,
    content,
    interim_agency
  )
  values (
    p_org,
    p_site_ids,
    p_period_from,
    p_period_to,
    v_content ->> 'format_version',
    (select auth.uid()),
    p_row_count,
    extensions.digest(pg_catalog.convert_to(p_content, 'UTF8'), 'sha256'),
    p_signature,
    p_signing_key_id,
    pg_catalog.convert_to(p_content, 'UTF8'),
    p_interim_agency
  )
  returning id into v_id;

  perform private.write_audit(
    p_org,
    'export.created',
    'export',
    v_id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'period_from', p_period_from,
      'period_to', p_period_to,
      'site_count', pg_catalog.cardinality(p_site_ids),
      'row_count', p_row_count,
      'signing_key_id', p_signing_key_id,
      'modules', v_modules,
      'agency_filter', case when p_interim_agency is not null then true end,
      'correction_count', case when v_is_v2 then pg_catalog.jsonb_array_length(v_corrections) end
    ))
  );

  return v_id;
end;
$$;

comment on function public.rpc_create_export(uuid, date, date, uuid[], integer, text, bytea, text, text) is
  'Privileged (fresh MFA), in scope: store a signed cloxa.export.v1 or v2 snapshot (v2 adds the correction history). p_interim_agency: only that agency''s workers.';

-- 4. Downloads of the two v2 files ---------------------------------------------------------------

create or replace function private.record_export_download(p_org uuid, p_export_id uuid, p_format text)
returns table (
  id uuid,
  organization_id uuid,
  site_ids uuid[],
  period_from date,
  period_to date,
  format_version text,
  created_by uuid,
  created_at timestamptz,
  row_count integer,
  content text,
  content_sha256_hex text,
  signature_hex text,
  signing_key_id text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_export public.exports;
begin
  if p_format is null or p_format not in ('csv', 'json', 'corrections_csv', 'manifest') then
    raise exception using errcode = '22023', message = 'invalid_format';
  end if;

  select stored.*
  into v_export
  from public.exports as stored
  where stored.id = p_export_id;

  if not found
    or v_export.organization_id is distinct from p_org
    or not private.export_scope_ok(v_export.organization_id, v_export.site_ids)
  then
    raise exception using errcode = '42501', message = 'not_authorized';
  end if;

  -- The corrections file and the manifest exist for v2 exports only.
  if p_format in ('corrections_csv', 'manifest') and v_export.format_version <> 'cloxa.export.v2' then
    raise exception using errcode = '22023', message = 'invalid_format';
  end if;

  perform private.write_audit(
    v_export.organization_id,
    'export.downloaded',
    'export',
    v_export.id,
    pg_catalog.jsonb_build_object('format', p_format)
  );

  return query
  select
    v_export.id,
    v_export.organization_id,
    v_export.site_ids,
    v_export.period_from,
    v_export.period_to,
    v_export.format_version,
    v_export.created_by,
    v_export.created_at,
    v_export.row_count,
    pg_catalog.convert_from(v_export.content, 'UTF8'),
    pg_catalog.encode(v_export.content_sha256, 'hex'),
    pg_catalog.encode(v_export.signature, 'hex'),
    v_export.signing_key_id;
end;
$$;

comment on function public.rpc_record_export_download(uuid, uuid, text) is
  'Privileged (fresh MFA), in scope, export of p_org: audit a download (csv/json; corrections_csv/manifest for v2), then return the stored export.';

comment on column public.correction_requests.reason is
  'Free text for the decider only. Null once the employee is anonymised (ADR 007); exports made before that keep the text until they are purged (ADR 011).';

-- Access ------------------------------------------------------------------------------------------

revoke all on function private.export_instant(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.export_rate_limited(uuid) from public, anon, authenticated, service_role;
revoke all on function private.export_corrections(uuid, timestamptz, timestamptz, uuid[], integer, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.rpc_export_corrections(uuid, timestamptz, timestamptz, uuid[], integer, timestamptz)
  from public, anon, authenticated, service_role;

grant execute on function public.rpc_export_corrections(uuid, timestamptz, timestamptz, uuid[], integer, timestamptz)
  to authenticated;
