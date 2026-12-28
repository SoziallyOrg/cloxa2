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

**Amendment (2026-12-11): site-filtered plan.** Plans have no site, so a site-filtered
export compared one site's shifts with the whole-day plan (a false shortfall for staff
at two sites). In a v2 export with a site list, a day on which the person also has a
shift that started at an unlisted site gets `planned_ms` and `deviation_ms` null (empty
CSV cells) and no plan for modules (overuren `above_planned_ms` and flexi's plan are
null); a day worked only elsewhere gets no row. The version stays `cloxa.export.v2` and
`csv_template` stays `cloxa.export.csv.v1`: the change only widens the row schema (null
both or neither, only with `site_ids`), so every stored v2 export parses, renders and
verifies byte-for-byte as before, and org-wide output is unchanged. `create_export`
checks row keys, not value types, so no migration. v1 (self exports, org-wide) is
unchanged. Night shifts still count on their start day only.

**Amendment (2026-12-28).** Durations in whole minutes and an open shift without
durations: ADR 020. Again only the row schema widens; no new version, no migration.
