# 013: Employee statute: set at creation, changeable later

**Status:** accepted · 2026-12-11

**Context.** `employees.statute` drives which modules and indicative counters apply.
Staff without a login always got 'other'; nobody could change a statute after creation.

**Decision.** `rpc_create_staff` takes `p_statute` (last, default 'other'); the old
four-argument functions are dropped, no overload remains. The allowed list lives in
`private.is_valid_statute` (also used by `invite_member`); invalid raises 22023.
`rpc_set_employee_statute` is separate (`update_employee` keeps its signature): fresh
MFA, same hierarchy as `update_employee`, refused after leaving, no-op when unchanged,
audited as `employee.statute_changed {from, to}`, 60 per actor per hour.

**Whole record, no history (owner, 2026-12-10).** The new statute applies to all
periods; counters are indicative. The sheet says so. `statute_valid_from` is post-pilot.

**Module data is kept.** Leaving a module's statute does not delete
`employee_module_data`; it is hidden and not editable until a fitting statute returns.
