# 011: Correction history in the signed export

**Status:** accepted · 2026-12-03 · Legal must-have 5; v1 had only an `edited` flag.

**Decision.** New exports are `cloxa.export.v2`: v1 plus `corrections` and per-shift
`correction_ids`; stored v1 rows stay as they are. A correction lists requester, reason,
decider, note and `changes` (original and new event: id, type, time, site; a rejected
request's new side has `id: null`). Actors are `{name, role}`, no e-mail. Listed:
approved and rejected requests of visible employees that touch the period or a listed
shift; max 5000. `rpc_export_corrections` (SECURITY DEFINER, same MFA and site scope)
takes the generation time as cut-off before the cap; events are read first, and a
correction whose events were not all read is left out. Shifts are tied to corrections by
event ids and supersede chains (a removed clock-out by its time), never by overlapping
instants. Files: `json` (stored bytes, never re-parsed), `csv`, `correcties`, and
`controle`, a manifest of the three file hashes with `csv_template`, signed at download
only for content whose stored signature verifies.

**Trust model (as ADR 004).** `create_export` checks each correction exists in the org
for that employee (and agency) with that kind, origin and decision, and that event ids
and sites belong to it; not names, roles, reason, times or event membership. Reason and
note are null for anonymised employees; earlier v2 exports keep them until purged.

**Open.** A correction whose events are all at other sites than the export's list is
left out although its shift (started at a listed site) shows `edited: true`. CSVs and
manifest are derived on download; `csv_template` and a frozen test make changes
deliberate. Roles are current, not those at decision time.
