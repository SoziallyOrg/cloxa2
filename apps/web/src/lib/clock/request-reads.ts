import "server-only";

import { cache } from "react";

import { myStatus } from "@cloxa/db";

import { createClient } from "@/lib/supabase/server";

import { loadClockingSites } from "./sites";

/**
 * The employee layout (clock bar) and the Klok page read the same status and
 * sites in one render. `cache()` shares each read within that request only:
 * nothing outlives it, so live clock state is never served stale across
 * requests. Pages and layouts use these; server actions keep the plain reads
 * (they run right after a write, and must see it).
 */
export const loadMyStatusOnce = cache(async () => myStatus(await createClient()));

export const loadClockingSitesOnce = cache(async (employeeId: string) =>
  loadClockingSites(await createClient(), employeeId),
);
