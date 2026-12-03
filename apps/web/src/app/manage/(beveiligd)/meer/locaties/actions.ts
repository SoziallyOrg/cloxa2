"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { createSite, updateSite } from "@cloxa/db";
import type { CatalogKey } from "@cloxa/i18n";

import { requireManager, type MemberContext } from "@/lib/auth/context";
import { mapSiteError } from "@/lib/manage/errors";
import { createClient } from "@/lib/supabase/server";

export interface SiteActionResult {
  readonly ok: boolean;
  readonly errorKey?: CatalogKey;
}

/** Locations are owner/admin business; the database checks it again (and fresh MFA). */
async function requireSiteAdmin(): Promise<MemberContext> {
  const context = await requireManager();
  if (context.membership.role !== "owner" && context.membership.role !== "admin") {
    redirect("/manage/meer");
  }
  return context;
}

const name = z.string().trim().min(1).max(200);

function refresh(): void {
  revalidatePath("/manage/meer/locaties");
  // Site lists elsewhere (team, kiosks) read the same rows.
  revalidatePath("/manage/team");
  revalidatePath("/manage/meer/kiosks");
}

export async function createSiteAction(input: {
  name: string;
}): Promise<SiteActionResult> {
  const context = await requireSiteAdmin();
  const parsed = name.safeParse(input.name);
  if (!parsed.success) return { ok: false, errorKey: "manageSites.errorName" };

  try {
    await createSite(await createClient(), {
      organizationId: context.membership.organizationId,
      name: parsed.data,
    });
  } catch (error) {
    return { ok: false, errorKey: mapSiteError(error) };
  }
  refresh();
  return { ok: true };
}

const updateInput = z.strictObject({ siteId: z.uuid(), name, active: z.boolean() });

/** Rename, deactivate or reactivate. The site id comes from the list the page rendered. */
export async function updateSiteAction(input: {
  siteId: string;
  name: string;
  active: boolean;
}): Promise<SiteActionResult> {
  await requireSiteAdmin();
  const parsed = updateInput.safeParse(input);
  if (!parsed.success) return { ok: false, errorKey: "manageSites.errorName" };

  try {
    await updateSite(await createClient(), parsed.data);
  } catch (error) {
    return { ok: false, errorKey: mapSiteError(error) };
  }
  refresh();
  return { ok: true };
}
