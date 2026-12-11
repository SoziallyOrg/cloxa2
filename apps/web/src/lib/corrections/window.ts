import "server-only";

import { DEFAULT_CORRECTION_MAX_AGE_DAYS, type CloxaClient } from "@cloxa/db";

import { correctionWindowDays } from "./days";

/**
 * Days the correction picker lists: the organisation's `correction_max_age_days`
 * (members can read their own organisation), or the default when unreadable.
 * The database stays the authority on what is accepted.
 */
export async function loadCorrectionWindowDays(
  supabase: CloxaClient,
  organizationId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error || !data) return DEFAULT_CORRECTION_MAX_AGE_DAYS;
  return correctionWindowDays(data.settings);
}
