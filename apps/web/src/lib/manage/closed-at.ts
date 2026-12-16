import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

/**
 * When the organization was closed, or null while it is open. The frame reads it
 * once per request. A failed read shows nothing: the database refuses the writes
 * anyway, this only explains why.
 */
export const loadClosedAt = cache(
  async (organizationId: string): Promise<string | null> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("organizations")
      .select("closed_at")
      .eq("id", organizationId)
      .maybeSingle();
    return error ? null : (data?.closed_at ?? null);
  },
);
