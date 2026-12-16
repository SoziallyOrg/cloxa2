/**
 * `rpc_my_status()` returns one row per organization the user has an employee
 * row in. Picks the row of the current employee, never "the first one".
 */
export function statusForEmployee<T extends { employee_id: string }>(
  rows: readonly T[],
  employeeId: string,
): T | undefined {
  return rows.find((row) => row.employee_id === employeeId);
}
