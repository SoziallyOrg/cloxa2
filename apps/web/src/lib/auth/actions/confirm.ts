"use server";

import type { Route } from "next";
import { redirect, RedirectType } from "next/navigation";

import { t } from "@cloxa/i18n";

import { createClient } from "@/lib/supabase/server";

import type { FormState } from "../form-state";
import { checkLinkVerify, recordLinkFailure, retryMinutes } from "../limiter";
import { parseConfirmType, parseTokenHash, safeNextPath } from "../redirects";
import { authErrorCode, isAuthUnavailable } from "../supabase-errors";

/**
 * POST half of `/auth/confirm`: exchanges an email link's `token_hash` for
 * session cookies. Only a deliberate button press (a same-origin server
 * action) spends the token, so mail scanners that prefetch links and
 * cross-site "login CSRF" pages cannot. Only failures count: 30 per client
 * IP, and past 300 overall link sign-in pauses for everyone (people then ask
 * for a code on the login page, which has its own limits).
 */
export async function confirmEmailLink(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const tokenHash = parseTokenHash(formData.get("token_hash"));
  const type = parseConfirmType(formData.get("type"));
  const next = safeNextPath(formData.get("next")) ?? "/start";
  // A link works once: every way out of here replaces it in the history.
  if (!tokenHash || !type) redirect("/login?fout=link", RedirectType.replace);

  const attempt = await checkLinkVerify();
  if (attempt.kind === "unavailable") return { error: t("login.unavailable") };
  if (attempt.kind === "paused") return { error: t("auth.confirm.paused") };
  if (attempt.kind === "blocked") {
    return {
      error: t("loginCode.blocked", {
        minutes: retryMinutes(attempt.retryAfterSeconds),
      }),
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) {
    // Supabase's own limit or an outage says nothing about the link: no failure recorded.
    if (isAuthUnavailable(error)) {
      console.error("link_verify_unavailable", authErrorCode(error));
      return { error: t("login.unavailable") };
    }
    await recordLinkFailure();
    redirect("/login?fout=link", RedirectType.replace);
  }

  // Passwordless app: a recovery link simply signs the user in.
  redirect(next as Route, RedirectType.replace);
}
