import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

export interface PendingCount {
  readonly count: number;
  /** The PostgREST error code when the count could not be read. */
  readonly errorCode: string | null;
}

/**
 * Open correction requests in the organization. The frame (the badge on
 * "Aanvragen") and Vandaag both need it: `cache()` reads it once per request.
 * Each caller decides what a failed read means.
 */
export const loadPendingCount = cache(
  async (organizationId: string): Promise<PendingCount> => {
    const supabase = await createClient();
    const { count, error } = await supabase
      .from("correction_requests")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "pending");
    return error
      ? { count: 0, errorCode: error.code ?? "unknown" }
      : { count: count ?? 0, errorCode: null };
  },
);
