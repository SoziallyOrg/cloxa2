"use server";

import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";

import { t } from "@cloxa/i18n";

import { env } from "@/lib/env.server";
import { createClient } from "@/lib/supabase/server";

import { requirePrivilegedRole, type MemberContext } from "../context";
import { COOKIE } from "../cookies";
import {
  otpauthUri,
  parseSixDigitCode,
  type EnrolState,
  type FormState,
} from "../form-state";
import {
  recordTotpVerify,
  resetUserAttempts,
  retryMinutes,
  undoTotpVerify,
} from "../limiter";
import { IDLE_TIMEOUT_SECONDS, mustUndoNewTotpFactor } from "../mfa";
import { setCloxaCookie } from "../server-cookies";
import { mintActivity } from "../session-cookies";
import { authErrorCode, isAuthUnavailable } from "../supabase-errors";

/**
 * TOTP codes are only 6 digits and Supabase sees our server's IP, so every
 * check also goes through the attempt limiter, keyed on the user id (never the
 * email, so a failed TOTP guess cannot lock anyone out of email login).
 */
async function limited(context: MemberContext): Promise<FormState | null> {
  const attempt = await recordTotpVerify(context.claims.userId);
  if (attempt.kind === "unavailable") return { error: t("login.unavailable") };
  if (attempt.kind !== "allowed") {
    return {
      error: t("loginCode.blocked", {
        minutes: retryMinutes(attempt.retryAfterSeconds),
      }),
    };
  }
  return null;
}

/**
 * What a refused code means. Supabase being busy or away says nothing about the code:
 * no "wrong code" then, and it does not cost the person one of the five attempts.
 */
async function refusedCode(
  context: MemberContext,
  error: Parameters<typeof isAuthUnavailable>[0],
): Promise<FormState> {
  if (!isAuthUnavailable(error)) return { error: t("mfa.invalid") };
  console.error("totp_verify_unavailable", authErrorCode(error));
  await undoTotpVerify(context.claims.userId);
  return { error: t("mfa.unavailable") };
}

/**
 * A verified factor starts the idle clock and lands the manager in `/manage`.
 * Every redirect here replaces the step it ends: "back" never opens it again.
 */
async function finishVerification(context: MemberContext): Promise<never> {
  await resetUserAttempts(context.claims.userId);
  await setCloxaCookie(
    COOKIE.activity,
    mintActivity(context.claims.userId, env.FLOW_COOKIE_SECRET),
    IDLE_TIMEOUT_SECONDS,
  );
  redirect("/manage", RedirectType.replace);
}

/** Creates a fresh TOTP factor and returns its QR code, secret and app link. */
export async function startEnrolment(): Promise<EnrolState> {
  await requirePrivilegedRole();
  const supabase = await createClient();

  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return { error: t("mfa.setupFailed"), enrolment: null };
  if (factors.totp.some((factor) => factor.status === "verified")) {
    redirect("/manage/beveiliging/controle", RedirectType.replace);
  }

  // Abandoned attempts leave unverified factors behind; start clean.
  for (const factor of factors.all) {
    if (factor.factor_type === "totp" && factor.status === "unverified") {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    issuer: "Cloxa",
    friendlyName: "Cloxa",
  });
  if (error) {
    console.error("mfa_enroll_failed", error.code ?? error.status);
    return { error: t("mfa.setupFailed"), enrolment: null };
  }

  return {
    error: null,
    enrolment: {
      factorId: data.id,
      qrCode: data.totp.qr_code,
      secret: data.totp.secret,
      uri: otpauthUri(data.totp.uri),
    },
  };
}

const factorId = z.uuid();

/** Confirms the new factor with a first code; the session becomes aal2. */
export async function confirmEnrolment(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const context = await requirePrivilegedRole();
  const id = factorId.safeParse(formData.get("factorId"));
  const code = parseSixDigitCode(formData.get("code"));
  if (!id.success) return { error: t("mfa.setupFailed") };
  if (!code) return { error: t("mfa.codeFormat") };

  const supabase = await createClient();
  // Only a first factor may be added here. A second one needs aal2 and the
  // recovery flow (TODO), never an aal1 session that may be hijacked.
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return { error: t("mfa.setupFailed") };
  if (factors.totp.some((factor) => factor.status === "verified")) {
    redirect("/manage/beveiliging/controle", RedirectType.replace);
  }

  const blocked = await limited(context);
  if (blocked) return blocked;

  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: id.data,
    code,
  });
  if (error) return refusedCode(context, error);

  // The check above and this verify are not atomic: two enrolments can both
  // pass it. Look again and undo ours if another factor won (fail closed if we
  // cannot tell). No activity cookie is set, so /manage stays locked.
  const { data: after, error: afterError } = await supabase.auth.mfa.listFactors();
  if (afterError || mustUndoNewTotpFactor(after.all, id.data)) {
    const { error: undoError } = await supabase.auth.mfa.unenroll({
      factorId: id.data,
    });
    if (undoError)
      console.error("mfa_unenroll_failed", undoError.code ?? undoError.status);
    return { error: afterError ? t("mfa.setupFailed") : t("auth.mfa.alreadyLinked") };
  }

  return finishVerification(context);
}

/** Re-verifies an existing factor: aal1 → aal2, or a fresh MFA timestamp. */
export async function verifyTotp(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const context = await requirePrivilegedRole();
  const code = parseSixDigitCode(formData.get("code"));
  if (!code) return { error: t("mfa.codeFormat") };

  const supabase = await createClient();
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return { error: t("mfa.unavailable") };
  const factor = factors.totp.find((candidate) => candidate.status === "verified");
  if (!factor) redirect("/manage/beveiliging/instellen", RedirectType.replace);

  const blocked = await limited(context);
  if (blocked) return blocked;

  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code,
  });
  if (error) return refusedCode(context, error);

  return finishVerification(context);
}
