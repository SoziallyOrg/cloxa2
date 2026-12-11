-- Pins the exact bytes the hash chains are built from, with literal inputs and outputs.
--
-- If one of these fails, a canonical function (clock_event_canonical,
-- audit_log_canonical, epoch_us, chain_hash) produces different bytes than before:
-- every stored hash of the old form would stop verifying. Never edit an expected value
-- to make this pass; add a suffix for NEW fields only (as '|offline' and
-- '|work_location=' were added) so old rows keep their bytes. See ADR 017.
--
-- Rows are built with jsonb_populate_record, so nothing is inserted and no trigger or
-- constraint is involved. All timestamps carry an explicit offset and the session runs
-- in another time zone, to show the encoding does not depend on TimeZone. The values
-- were computed outside Postgres (Python, hashlib) from the documented format.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, pg_catalog;
set local "request.jwt.claim.sub" = '';
set local timezone = 'Asia/Kolkata';

select plan(23);

-- Canonical text -----------------------------------------------------------------------------

select is(
  private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003401", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-03-02T08:00:00.123456+01:00", "server_at": "2026-03-02T08:00:00.123456+01:00", "source": "app", "offline": false, "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "geo": {"lat": 50.85, "lng": 4.35, "accuracy_m": 12}}'::jsonb)),
  '30000000-0000-4000-8000-000000003401|10000000-0000-4000-8000-0000000034a0|20000000-0000-4000-8000-0000000034a1|40000000-0000-4000-8000-0000000034a2|clock_in|1772434800123456|1772434800123456||app|||00000000-0000-4000-8000-0000000034a3||{"lat": 50.85, "lng": 4.35, "accuracy_m": 12}',
  'canonical text of a live event with a location (geo)'
);

select is(
  private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003402", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_out", "occurred_at": "2026-07-15T17:30:00+02:00", "server_at": "2026-07-15T17:45:10.5+02:00", "source": "app", "offline": true, "client_captured_at": "2026-07-15T17:30:00+02:00", "actor_user_id": "00000000-0000-4000-8000-0000000034a3"}'::jsonb)),
  '30000000-0000-4000-8000-000000003402|10000000-0000-4000-8000-0000000034a0|20000000-0000-4000-8000-0000000034a1|40000000-0000-4000-8000-0000000034a2|clock_out|1784129400000000|1784130310500000|1784129400000000|app|||00000000-0000-4000-8000-0000000034a3|||offline',
  'canonical text of an offline event (suffix |offline, device time differs from server time)'
);

select is(
  private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003403", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-10-26T06:00:00-04:00", "server_at": "2026-10-26T06:00:00.000001-04:00", "source": "app", "offline": false, "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "work_location": "home"}'::jsonb)),
  '30000000-0000-4000-8000-000000003403|10000000-0000-4000-8000-0000000034a0|20000000-0000-4000-8000-0000000034a1|40000000-0000-4000-8000-0000000034a2|clock_in|1793008800000000|1793008800000001||app|||00000000-0000-4000-8000-0000000034a3|||work_location=home',
  'canonical text of a located shift start (suffix |work_location=home)'
);

select is(
  private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003404", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-11-02T09:00:00+00:00", "server_at": "2026-11-02T09:20:00+00:00", "source": "mobile", "offline": true, "client_captured_at": "2026-11-02T09:00:00+00:00", "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "work_location": "site"}'::jsonb)),
  '30000000-0000-4000-8000-000000003404|10000000-0000-4000-8000-0000000034a0|20000000-0000-4000-8000-0000000034a1|40000000-0000-4000-8000-0000000034a2|clock_in|1793610000000000|1793611200000000|1793610000000000|mobile|||00000000-0000-4000-8000-0000000034a3|||offline|work_location=site',
  'canonical text of an offline event with a work location (both suffixes, in that order)'
);

select is(
  private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003405", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_out", "occurred_at": "2026-12-01T16:00:00+01:00", "server_at": "2026-12-01T16:00:00+01:00", "source": "kiosk", "offline": false, "device_id": "60000000-0000-4000-8000-0000000034a4"}'::jsonb)),
  '30000000-0000-4000-8000-000000003405|10000000-0000-4000-8000-0000000034a0|20000000-0000-4000-8000-0000000034a1|40000000-0000-4000-8000-0000000034a2|clock_out|1796137200000000|1796137200000000||kiosk||||60000000-0000-4000-8000-0000000034a4|',
  'canonical text of a kiosk event (no actor, a device)'
);

select is(
  private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003407", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-12-04T08:00:00+01:00", "server_at": "2026-12-04T08:00:00+01:00", "source": "app", "offline": false}'::jsonb)),
  '30000000-0000-4000-8000-000000003407|10000000-0000-4000-8000-0000000034a0|20000000-0000-4000-8000-0000000034a1|40000000-0000-4000-8000-0000000034a2|clock_in|1796367600000000|1796367600000000||app|||||',
  'canonical text of an event with every optional field empty (nulls keep their position)'
);

select is(
  private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003406", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "void", "occurred_at": "2026-12-02T10:00:00+01:00", "server_at": "2026-12-03T09:00:00+01:00", "source": "correction", "offline": false, "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "supersedes_event_id": "50000000-0000-4000-8000-0000000034a5", "correction_id": "70000000-0000-4000-8000-0000000034a6"}'::jsonb)),
  '30000000-0000-4000-8000-000000003406|10000000-0000-4000-8000-0000000034a0|20000000-0000-4000-8000-0000000034a1|40000000-0000-4000-8000-0000000034a2|void|1796202000000000|1796284800000000||correction|50000000-0000-4000-8000-0000000034a5|70000000-0000-4000-8000-0000000034a6|00000000-0000-4000-8000-0000000034a3||',
  'canonical text of a correction void (supersedes, correction, no client time)'
);

select is(
  private.audit_log_canonical(jsonb_populate_record(null::public.audit_log, '{"id": "80000000-0000-4000-8000-000000003401", "organization_id": "10000000-0000-4000-8000-0000000034a0", "action": "employee.statute_changed", "entity": "employee", "metadata": {"zeta": 1, "a": {"y": [1, 2, {"k": null}], "x": true}, "bb": "caf\u00e9"}, "created_at": "2026-04-01T12:00:00.000999+02:00", "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "entity_id": "40000000-0000-4000-8000-0000000034a2"}'::jsonb)),
  U&'80000000-0000-4000-8000-000000003401|10000000-0000-4000-8000-0000000034a0|00000000-0000-4000-8000-0000000034a3|employee.statute_changed|employee|40000000-0000-4000-8000-0000000034a2|{"a": {"x": true, "y": [1, 2, {"k": null}]}, "bb": "caf\00e9", "zeta": 1}|1775037600000999',
  'canonical text of an audit row with nested metadata, non-ASCII text and an actor'
);

select is(
  private.audit_log_canonical(jsonb_populate_record(null::public.audit_log, '{"id": "80000000-0000-4000-8000-000000003402", "organization_id": "10000000-0000-4000-8000-0000000034a0", "action": "organization.retention_applied", "entity": "organization", "metadata": {}, "created_at": "2026-12-11T03:15:00+01:00"}'::jsonb)),
  '80000000-0000-4000-8000-000000003402|10000000-0000-4000-8000-0000000034a0||organization.retention_applied|organization||{}|1796955300000000',
  'canonical text of an audit row with no actor, no entity id and empty metadata'
);

-- Timestamps ----------------------------------------------------------------------------------

select is(private.epoch_us('2026-03-02T08:00:00.123456+01:00'::timestamptz), '1772434800123456', 'epoch_us: integer microseconds, offset applied');

select is(private.epoch_us('1969-12-31T23:59:59.999999+00:00'::timestamptz), '-1', 'epoch_us: before 1970 is negative');

-- Hashes: sha256(prev_hash || utf8(canonical)) -------------------------------------------------

select is(encode(private.chain_genesis(), 'hex'), repeat('00', 32), 'the genesis hash is 32 zero bytes');

select is(
  encode(private.chain_hash(private.chain_genesis(), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003401", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-03-02T08:00:00.123456+01:00", "server_at": "2026-03-02T08:00:00.123456+01:00", "source": "app", "offline": false, "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "geo": {"lat": 50.85, "lng": 4.35, "accuracy_m": 12}}'::jsonb))), 'hex'),
  '6c8883ca8952b9be154f25963e2d124f5b4f9cce7736aa2dd3c7546bc8170139',
  'first-link hash of a live event with a location (geo)'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003402", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_out", "occurred_at": "2026-07-15T17:30:00+02:00", "server_at": "2026-07-15T17:45:10.5+02:00", "source": "app", "offline": true, "client_captured_at": "2026-07-15T17:30:00+02:00", "actor_user_id": "00000000-0000-4000-8000-0000000034a3"}'::jsonb))), 'hex'),
  '7a0b30e3458c6d4b45734170fbce64910e09adc4b02f11ab42af933aba204688',
  'first-link hash of an offline event (suffix |offline, device time differs from server time)'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003403", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-10-26T06:00:00-04:00", "server_at": "2026-10-26T06:00:00.000001-04:00", "source": "app", "offline": false, "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "work_location": "home"}'::jsonb))), 'hex'),
  '89eaac2b3aaa840a66f79bdad625096e175c3a7b25b7e57a33b5342d660ae97f',
  'first-link hash of a located shift start (suffix |work_location=home)'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003404", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-11-02T09:00:00+00:00", "server_at": "2026-11-02T09:20:00+00:00", "source": "mobile", "offline": true, "client_captured_at": "2026-11-02T09:00:00+00:00", "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "work_location": "site"}'::jsonb))), 'hex'),
  '20da0fe6d4160c7942af93d7805f5ac53ee1446b37270cf6065e7b225b89d8a6',
  'first-link hash of an offline event with a work location (both suffixes, in that order)'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003405", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_out", "occurred_at": "2026-12-01T16:00:00+01:00", "server_at": "2026-12-01T16:00:00+01:00", "source": "kiosk", "offline": false, "device_id": "60000000-0000-4000-8000-0000000034a4"}'::jsonb))), 'hex'),
  '8f4b15a14181ddca7bacd1d4aa73be4eba70293598b7c03e2292897b7c62fe16',
  'first-link hash of a kiosk event (no actor, a device)'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003407", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_in", "occurred_at": "2026-12-04T08:00:00+01:00", "server_at": "2026-12-04T08:00:00+01:00", "source": "app", "offline": false}'::jsonb))), 'hex'),
  '8aea7d2798e4cf95d15ebf945802e2afed386d264ff24c7ea2a2a7829c0830f2',
  'first-link hash of an event with every optional field empty (nulls keep their position)'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003406", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "void", "occurred_at": "2026-12-02T10:00:00+01:00", "server_at": "2026-12-03T09:00:00+01:00", "source": "correction", "offline": false, "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "supersedes_event_id": "50000000-0000-4000-8000-0000000034a5", "correction_id": "70000000-0000-4000-8000-0000000034a6"}'::jsonb))), 'hex'),
  'b40a8d11a0f5264b00128dfd96a0608e6b20a3d1eeed8f6753cb5f5c39f6f0bf',
  'first-link hash of a correction void (supersedes, correction, no client time)'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.audit_log_canonical(jsonb_populate_record(null::public.audit_log, '{"id": "80000000-0000-4000-8000-000000003401", "organization_id": "10000000-0000-4000-8000-0000000034a0", "action": "employee.statute_changed", "entity": "employee", "metadata": {"zeta": 1, "a": {"y": [1, 2, {"k": null}], "x": true}, "bb": "caf\u00e9"}, "created_at": "2026-04-01T12:00:00.000999+02:00", "actor_user_id": "00000000-0000-4000-8000-0000000034a3", "entity_id": "40000000-0000-4000-8000-0000000034a2"}'::jsonb))), 'hex'),
  '5fde695a6da47bb54b4ba235fcf9c8977d566e18ce15cbf8619c46fa4e4e27ae',
  'first-link hash of an audit row with nested metadata, non-ASCII text and an actor'
);

select is(
  encode(private.chain_hash(private.chain_genesis(), private.audit_log_canonical(jsonb_populate_record(null::public.audit_log, '{"id": "80000000-0000-4000-8000-000000003402", "organization_id": "10000000-0000-4000-8000-0000000034a0", "action": "organization.retention_applied", "entity": "organization", "metadata": {}, "created_at": "2026-12-11T03:15:00+01:00"}'::jsonb))), 'hex'),
  '14558d58c4ac4d19091a314d68ad8a01e76f49a9aca0c95b83b84041d623f552',
  'first-link hash of an audit row with no actor, no entity id and empty metadata'
);

select is(
  encode(private.chain_hash(decode('6c8883ca8952b9be154f25963e2d124f5b4f9cce7736aa2dd3c7546bc8170139', 'hex'), private.clock_event_canonical(jsonb_populate_record(null::public.clock_events, '{"id": "30000000-0000-4000-8000-000000003402", "organization_id": "10000000-0000-4000-8000-0000000034a0", "site_id": "20000000-0000-4000-8000-0000000034a1", "employee_id": "40000000-0000-4000-8000-0000000034a2", "type": "clock_out", "occurred_at": "2026-07-15T17:30:00+02:00", "server_at": "2026-07-15T17:45:10.5+02:00", "source": "app", "offline": true, "client_captured_at": "2026-07-15T17:30:00+02:00", "actor_user_id": "00000000-0000-4000-8000-0000000034a3"}'::jsonb))), 'hex'),
  'a21f8e71ed75b5fb20f3a16ed9d4ec4f8cc556609c62c583a267a7690a7670b1',
  'second link of the clock chain hashes the previous hash first'
);

select is(
  encode(private.chain_hash(decode('5fde695a6da47bb54b4ba235fcf9c8977d566e18ce15cbf8619c46fa4e4e27ae', 'hex'), private.audit_log_canonical(jsonb_populate_record(null::public.audit_log, '{"id": "80000000-0000-4000-8000-000000003402", "organization_id": "10000000-0000-4000-8000-0000000034a0", "action": "organization.retention_applied", "entity": "organization", "metadata": {}, "created_at": "2026-12-11T03:15:00+01:00"}'::jsonb))), 'hex'),
  '5aa47be24efb3ffc570ece3e983a866e0c69884acd7dd66c18009736a75c7136',
  'second link of the audit chain hashes the previous hash first'
);

select * from finish();
rollback;
