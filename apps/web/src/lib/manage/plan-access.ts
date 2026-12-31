import {
  mayCorrect,
  type CorrectionTarget,
  type CorrectionViewer,
} from "./correct-access";

/**
 * Who is offered the schedule and the module data of whom. Display only: the
 * database (`rpc_set_schedule`, `rpc_set_employee_module_data`) enforces it.
 * Owners and admins may for anyone; a manager as for a correction: employees and
 * people without a login, never themselves. The role of somebody with a login is
 * unreadable for a manager, so then the database has the final say.
 */
export function mayPlan(
  viewer: CorrectionViewer,
  target: Omit<CorrectionTarget, "inactive">,
): boolean {
  if (viewer.role === "owner" || viewer.role === "admin") return true;
  return mayCorrect(viewer, target);
}
