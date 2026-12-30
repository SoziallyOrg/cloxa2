import "server-only";

import type { ListValues } from "@/lib/list/filter-state";
import { loadSitesByEmployee } from "@/lib/manage/site-assignments";
import { allPages } from "@/lib/supabase/paginate";
import type { createClient } from "@/lib/supabase/server";

import { loadSchedules } from "./batch";
import type { PlanPerson } from "./team-plan";
import type { WeekRange } from "./week-range";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export interface TeamPlan {
  readonly sites: readonly { id: string; name: string }[];
  /** Everyone the viewer may choose from. */
  readonly everyone: readonly { id: string; name: string }[];
  readonly people: readonly PlanPerson[];
}

/**
 * The plan of the team as the viewer may see it (RLS: a manager gets the people of the
 * own locations), with the choices applied. The page and the file both come from here,
 * so they never differ.
 */
export async function loadTeamPlan(
  supabase: Supabase,
  organizationId: string,
  values: ListValues,
  weeks: readonly WeekRange[],
): Promise<TeamPlan> {
  const from = weeks[0]!.from;
  const to = weeks.at(-1)!.to;
  const [sitesResult, sitesByEmployee, employees] = await Promise.all([
    supabase
      .from("sites")
      .select("id, name")
      .eq("organization_id", organizationId)
      .order("name"),
    loadSitesByEmployee(supabase, organizationId),
    allPages<{
      id: string;
      display_name: string;
      employee_code: string | null;
      statute: string;
    }>("employees", (start, end) =>
      supabase
        .from("employees")
        .select("id, display_name, employee_code, statute")
        .eq("organization_id", organizationId)
        .is("anonymised_at", null)
        // Who left during these weeks was still planned before.
        .or(`active.eq.true,left_at.gte.${from}`)
        .order("display_name")
        .order("id")
        .range(start, end),
    ),
  ]);
  if (sitesResult.error) throw new Error(`sites_unavailable:${sitesResult.error.code}`);
  const siteNames = new Map(sitesResult.data.map((site) => [site.id, site.name]));

  const chosen = employees.filter(
    (employee) =>
      (!values.persoon || employee.id === values.persoon) &&
      (!values.statuut || employee.statute === values.statuut) &&
      (!values.site || sitesByEmployee.get(employee.id)?.has(values.site)),
  );
  const plans = await loadSchedules(supabase, {
    organizationId,
    employeeIds: chosen.map(({ id }) => id),
    from,
    to,
  });
  return {
    sites: sitesResult.data,
    everyone: employees.map(({ id, display_name }) => ({ id, name: display_name })),
    people: chosen
      .map((employee) => ({
        id: employee.id,
        name: employee.display_name,
        code: employee.employee_code,
        sites: [...(sitesByEmployee.get(employee.id) ?? [])].flatMap(
          (id) => siteNames.get(id) ?? [],
        ),
        rows: plans.get(employee.id) ?? [],
      }))
      .filter(({ rows }) => values.toon === "iedereen" || rows.length > 0),
  };
}
