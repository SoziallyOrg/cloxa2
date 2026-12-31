import "server-only";

import type { CloxaClient } from "@cloxa/db";

export interface ClockingSite {
  readonly id: string;
  readonly name: string;
}

/**
 * The employee's active, assigned sites by name (under RLS). The clock RPCs
 * accept exactly these, so the page and `chooseSiteAction` offer the same list.
 */
export async function loadClockingSites(
  supabase: CloxaClient,
  employeeId: string,
): Promise<ClockingSite[]> {
  const { data: assignments, error: assignmentsError } = await supabase
    .from("site_assignments")
    .select("site_id")
    .eq("employee_id", employeeId);
  if (assignmentsError) {
    throw new Error(`site_assignments_unavailable:${assignmentsError.code}`);
  }
  const siteIds = assignments.map((row) => row.site_id);
  if (siteIds.length === 0) return [];

  const { data: sites, error: sitesError } = await supabase
    .from("sites")
    .select("id, name")
    .in("id", siteIds)
    .eq("active", true)
    .order("name");
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  return sites;
}
