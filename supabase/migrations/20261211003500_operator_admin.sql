-- Operator admin (P35), all service_role only through `pnpm ops`:
--
-- * forget: delete one pilot request on request of the applicant (right to erasure),
--   whatever its status. The organization an activated request created is kept; only
--   the request record (contact person's personal data) goes. No audit_log row: that
--   table is per organization and an open or rejected request has none.
-- * activate: the organization name can be corrected at activation (p_org_name), so
--   a typo from the public form does not become the customer's permanent name. The
--   first site takes the corrected name unless a site name is given.
-- * submit: returns the new request's id (null when rate limited) so the operator
--   notification mail can name the request without any personal data.

-- Submit: boolean -> uuid -----------------------------------------------------------------------

drop function public.rpc_submit_pilot_request(text, text, text, text, text, text, text, text, boolean, bytea, bytea);
drop function private.submit_pilot_request(text, text, text, text, text, text, text, text, boolean, bytea, bytea);

create function private.submit_pilot_request(
  p_company_name text,
  p_vat_number text,
  p_contact_name text,
  p_email text,
  p_phone text,
  p_employee_range text,
  p_sector text,
  p_message text,
  p_consent boolean,
  p_email_hash bytea,
  p_ip_hash bytea
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_id uuid;
begin
  if p_consent is not true
    or p_email_hash is null or pg_catalog.octet_length(p_email_hash) <> 32
    or (p_ip_hash is not null and pg_catalog.octet_length(p_ip_hash) <> 32)
    or p_company_name is null or pg_catalog.char_length(pg_catalog.btrim(p_company_name)) not between 1 and 200
    or not coalesce(private.is_valid_be_vat(p_vat_number), false)
    or p_contact_name is null or pg_catalog.char_length(pg_catalog.btrim(p_contact_name)) not between 1 and 200
    or v_email is null or pg_catalog.char_length(v_email) not between 3 and 254 or v_email not like '%_@_%'
    or (p_phone is not null and pg_catalog.char_length(p_phone) not between 1 and 40)
    or p_employee_range is null or p_sector is null
    or (p_message is not null and pg_catalog.char_length(p_message) not between 1 and 1000)
  then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  -- Serialize per key so parallel calls cannot all slip under a limit. Fixed
  -- order: email, then IP.
  perform pg_catalog.pg_advisory_xact_lock(1010, pg_catalog.hashtext(pg_catalog.encode(p_email_hash, 'hex')));
  if p_ip_hash is not null then
    perform pg_catalog.pg_advisory_xact_lock(1011, pg_catalog.hashtext(pg_catalog.encode(p_ip_hash, 'hex')));
  end if;

  delete from private.auth_attempts as expired
  where expired.created_at < v_now - interval '24 hours';

  if private.auth_window_retry_after(p_email_hash, 'pilot_request_email', 3, interval '24 hours', v_now) > 0
    or (
      p_ip_hash is not null
      and private.auth_window_retry_after(p_ip_hash, 'pilot_request_ip', 10, interval '24 hours', v_now) > 0
    )
  then
    return null;
  end if;

  insert into private.auth_attempts (key_hash, kind) values (p_email_hash, 'pilot_request_email');
  if p_ip_hash is not null then
    insert into private.auth_attempts (key_hash, kind) values (p_ip_hash, 'pilot_request_ip');
  end if;

  insert into private.pilot_requests (
    company_name, vat_number, contact_name, email, phone, employee_range, sector, message
  )
  values (
    pg_catalog.btrim(p_company_name), p_vat_number, pg_catalog.btrim(p_contact_name), v_email,
    nullif(pg_catalog.btrim(p_phone), ''), p_employee_range, p_sector,
    nullif(pg_catalog.btrim(p_message), '')
  )
  returning id into v_id;
  return v_id;
exception
  -- An unknown range or sector: the same code as any other bad input.
  when check_violation then
    raise exception using errcode = '22023', message = 'invalid_input';
end;
$$;

comment on function private.submit_pilot_request(text, text, text, text, text, text, text, text, boolean, bytea, bytea) is
  'Stores a pilot request unless the caller is over 3 per email / 10 per IP per 24 hours. Returns the new request id, or null when limited.';

create function public.rpc_submit_pilot_request(
  p_company_name text,
  p_vat_number text,
  p_contact_name text,
  p_email text,
  p_phone text,
  p_employee_range text,
  p_sector text,
  p_message text,
  p_consent boolean,
  p_email_hash bytea,
  p_ip_hash bytea
)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select private.submit_pilot_request(
    p_company_name, p_vat_number, p_contact_name, p_email, p_phone,
    p_employee_range, p_sector, p_message, p_consent, p_email_hash, p_ip_hash
  );
$$;

comment on function public.rpc_submit_pilot_request(text, text, text, text, text, text, text, text, boolean, bytea, bytea) is
  'service_role only (after Turnstile and the honeypot): store a pilot request. Returns its id; null when rate limited (callers show the same answer).';

-- Activate with a corrected organization name -----------------------------------------------------

drop function public.rpc_admin_activate_pilot_request(uuid, uuid, text);
drop function private.activate_pilot_request(uuid, uuid, text);

create function private.activate_pilot_request(
  p_request_id uuid,
  p_owner_user_id uuid,
  p_site_name text default null,
  p_org_name text default null
)
returns table (organization_id uuid, site_id uuid, membership_id uuid, employee_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_request private.pilot_requests%rowtype;
  v_created record;
  v_org_name text;
begin
  if p_org_name is not null and pg_catalog.char_length(pg_catalog.btrim(p_org_name)) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'invalid_input';
  end if;

  select * into v_request
  from private.pilot_requests as r
  where r.id = p_request_id
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'request_not_found';
  end if;
  if v_request.status <> 'open' then
    raise exception using errcode = 'P0001', message = 'request_not_open';
  end if;

  v_org_name := coalesce(pg_catalog.btrim(p_org_name), v_request.company_name);

  -- create_organization names the first site after the organization.
  select * into v_created
  from private.create_organization(v_org_name, p_owner_user_id, v_request.contact_name);

  if nullif(pg_catalog.btrim(p_site_name), '') is not null then
    update public.sites as s
    set name = pg_catalog.btrim(p_site_name)
    where s.id = v_created.site_id;
  end if;

  update private.pilot_requests as r
  set status = 'activated', handled_at = pg_catalog.clock_timestamp(), organization_id = v_created.organization_id
  where r.id = p_request_id;

  return query select v_created.organization_id, v_created.site_id, v_created.membership_id, v_created.employee_id;
end;
$$;

comment on function private.activate_pilot_request(uuid, uuid, text, text) is
  'Creates the organization for an open pilot request (owner = the invited login; name = p_org_name when given, else the requested company name) and marks it activated. Audited by create_organization.';

create function public.rpc_admin_activate_pilot_request(
  p_request_id uuid,
  p_owner_user_id uuid,
  p_site_name text default null,
  p_org_name text default null
)
returns table (organization_id uuid, site_id uuid, membership_id uuid, employee_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  select * from private.activate_pilot_request(p_request_id, p_owner_user_id, p_site_name, p_org_name);
$$;

comment on function public.rpc_admin_activate_pilot_request(uuid, uuid, text, text) is
  'service_role only: create the organization (optionally with a corrected name), first site and owner for an open pilot request.';

-- Forget -------------------------------------------------------------------------------------------

create function private.forget_pilot_request(p_request_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  -- The organization an activated request created stays: only the contact person's
  -- record goes. No audit_log row: that table needs an organization.
  delete from private.pilot_requests as r
  where r.id = p_request_id;
  get diagnostics v_deleted = row_count;
  return v_deleted = 1;
end;
$$;

comment on function private.forget_pilot_request(uuid) is
  'Deletes one pilot request, whatever its status (erasure on request). Returns whether a row was deleted.';

create function public.rpc_admin_forget_pilot_request(p_request_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.forget_pilot_request(p_request_id);
$$;

comment on function public.rpc_admin_forget_pilot_request(uuid) is
  'service_role only: delete one pilot request (any status). False when there is no such request.';

-- Grants ------------------------------------------------------------------------------------------

revoke all on function private.submit_pilot_request(text, text, text, text, text, text, text, text, boolean, bytea, bytea)
  from public, anon, authenticated, service_role;
revoke all on function public.rpc_submit_pilot_request(text, text, text, text, text, text, text, text, boolean, bytea, bytea)
  from public, anon, authenticated, service_role;
revoke all on function private.activate_pilot_request(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_activate_pilot_request(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
revoke all on function private.forget_pilot_request(uuid) from public, anon, authenticated, service_role;
revoke all on function public.rpc_admin_forget_pilot_request(uuid) from public, anon, authenticated, service_role;

grant execute on function public.rpc_submit_pilot_request(text, text, text, text, text, text, text, text, boolean, bytea, bytea)
  to service_role;
grant execute on function public.rpc_admin_activate_pilot_request(uuid, uuid, text, text) to service_role;
grant execute on function public.rpc_admin_forget_pilot_request(uuid) to service_role;
