import "server-only";

import { cookies } from "next/headers";

import { COOKIE } from "@/lib/auth/cookies";
import { setCloxaCookie } from "@/lib/auth/server-cookies";

/**
 * Which site an employee assigned to more than one clocks at. Not security
 * sensitive (every RPC re-checks the assignment server-side), so it is not
 * signed. It is a Cloxa cookie all the same: logout clears it, so the next
 * person on a shared browser picks their own site.
 */
export const SITE_COOKIE = COOKIE.site;
const SITE_TTL_SECONDS = 30 * 24 * 3600;

export async function readChosenSiteId(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(SITE_COOKIE)?.value ?? null;
}

export async function setChosenSiteId(siteId: string): Promise<void> {
  await setCloxaCookie(SITE_COOKIE, siteId, SITE_TTL_SECONDS);
}
