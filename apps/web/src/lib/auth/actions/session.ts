"use server";

import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";

import type { CatalogKey } from "@cloxa/i18n";

import { env } from "@/lib/env.server";
import { createClient } from "@/lib/supabase/server";

import { requireSignedIn } from "../context";
import { COOKIE, ORG_TTL_SECONDS } from "../cookies";
import { clearAllCloxaCookies, setCloxaCookie } from "../server-cookies";
import { mintOrgChoice } from "../session-cookies";
import { authErrorCode } from "../supabase-errors";

/** Why signing out did not work; it redirects when it did. */
export interface SignOutRefusal {
  readonly errorKey: CatalogKey;
}

/** Sign out on this device only. POST-only (server action), never a GET link. */
export async function logout(): Promise<never> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) console.error("sign_out_failed", "local", authErrorCode(error));
  // Cookies go regardless: this browser is signed out even if the call failed.
  await clearAllCloxaCookies();
  redirect("/login");
}

/**
 * Revoke every session of this user, on all devices. For a lost phone, so it never
 * says it worked when it did not. Straight to the logout call: `auth.signOut` treats a
 * 401, 403 or 404 as "signed out already" while nothing was revoked.
 */
export async function logoutEverywhere(): Promise<SignOutRefusal> {
  const supabase = await createClient();
  const { data, error: sessionError } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const error = token
    ? (await supabase.auth.admin.signOut(token, "global")).error
    : sessionError;
  if (error || !token) {
    console.error("sign_out_failed", "global", authErrorCode(error));
    // Still signed in here, so they can try again.
    return { errorKey: "session.logoutEverywhereError" };
  }
  await clearAllCloxaCookies();
  redirect("/login");
}

const organizationId = z.uuid();

/** Stores the chosen organization, if it is one of the user's active memberships. */
export async function chooseOrganization(formData: FormData): Promise<never> {
  const context = await requireSignedIn();
  const parsed = organizationId.safeParse(formData.get("organizationId"));
  const memberships = context.kind === "none" ? [] : context.memberships;

  if (
    parsed.success &&
    memberships.some((membership) => membership.organizationId === parsed.data)
  ) {
    await setCloxaCookie(
      COOKIE.org,
      mintOrgChoice(context.claims.userId, parsed.data, env.FLOW_COOKIE_SECRET),
      ORG_TTL_SECONDS,
    );
  }
  // Like the location picker: "back" goes past the choice, not to it.
  redirect("/start", RedirectType.replace);
}
