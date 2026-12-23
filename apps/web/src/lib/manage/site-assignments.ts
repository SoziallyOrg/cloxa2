import { allPages } from "@/lib/supabase/paginate";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Which sites each person works on: all of them, however large the organization. */
export async function loadSitesByEmployee(
  supabase: Supabase,
  organizationId: string,
): Promise<Map<string, Set<string>>> {
  const rows = await allPages<{ employee_id: string | null; site_id: string }>(
    "site_assignments",
    (from, to) =>
      supabase
        .from("site_assignments")
        .select("employee_id, site_id")
        .eq("organization_id", organizationId)
        .not("employee_id", "is", null)
        .order("id")
        .range(from, to),
  );
  const byEmployee = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.employee_id === null) continue;
    const sites = byEmployee.get(row.employee_id) ?? new Set<string>();
    sites.add(row.site_id);
    byEmployee.set(row.employee_id, sites);
  }
  return byEmployee;
}
