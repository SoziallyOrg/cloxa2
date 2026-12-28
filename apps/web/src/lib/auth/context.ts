import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { acceptMembership, amPrivileged, type CloxaClient } from "@cloxa/db";

import { env } from "@/lib/env.server";
import { createClient } from "@/lib/supabase/server";

import { COOKIE } from "./cookies";
import { decideManageAccess, type ManageGate } from "./mfa";
import {
  chooseMembership,
  destinationFor,
  isPrivileged,
  isRole,
  type ActiveMembership,
  type RoutingState,
} from "./routing";
import { readActivity, readOrgChoice } from "./session-cookies";
import { decideSessionCheck, SIGNED_OUT_PATH } from "./session-check";
import { authErrorCode, isAuthUnavailable } from "./supabase-errors";

export interface VerifiedClaims {
  userId: string;
  email: string | null;
  aal: unknown;
  amr: unknown;
}

export type AuthContext =
  | { kind: "anonymous" }
  | { kind: "none"; claims: VerifiedClaims }
  | { kind: "choose"; claims: VerifiedClaims; memberships: readonly ActiveMembership[] }
  | {
      kind: "member";
      claims: VerifiedClaims;
      membership: ActiveMembership;
      /** The user's active employee row in this organization, if any. */
      employeeId: string | null;
      memberships: readonly ActiveMembership[];
    };

interface MembershipRow {
  id: string;
  organization_id: string;
  role: string;
  status: string;
}

async function loadMemberships(
  supabase: CloxaClient,
  userId: string,
): Promise<MembershipRow[]> {
  const { data, error } = await supabase
    .from("memberships")
    .select("id, organization_id, role, status")
    .eq("user_id", userId);
  if (error) throw new Error(`memberships_unavailable:${error.code}`);
  return data;
}

async function activeRows(
  supabase: CloxaClient,
  userId: string,
): Promise<MembershipRow[]> {
  let rows = await loadMemberships(supabase, userId);

  // First login after an invitation: activate the linked memberships, but only
  // for a login that belongs nowhere yet. Someone who already works in an
  // organization answers a new invitation themselves (the chooser, ADR 012).
  if (
    rows.some((row) => row.status === "invited") &&
    !rows.some((row) => row.status === "active")
  ) {
    try {
      await acceptMembership(supabase);
      rows = await loadMemberships(supabase, userId);
    } catch (error) {
      // No PII: the RPC error code is enough to investigate.
      console.error("accept_membership_failed", (error as { code?: string }).code);
    }
  }

  return rows.filter((row) => row.status === "active" && isRole(row.role));
}

function toActiveMemberships(
  active: readonly MembershipRow[],
  names: ReadonlyMap<string, string>,
): ActiveMembership[] {
  return active
    .map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      organizationName: names.get(row.organization_id) ?? "",
      role: row.role as ActiveMembership["role"],
    }))
    .sort((a, b) => a.organizationName.localeCompare(b.organizationName, "nl-BE"));
}

/**
 * Who is signed in and in which organization, from a verified JWT
 * (`getClaims`) plus RLS-scoped reads. Never from a decoded cookie alone.
 * Cached per request, so layouts and pages share one lookup.
 *
 * Throws when Supabase could not say who this is (busy, down): the page then shows
 * "probeer opnieuw". Never "anonymous": that leads to /login, which also clears the
 * clock screen kept for a moment without internet.
 */
export const getAuthContext = cache(async (): Promise<AuthContext> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (!data?.claims) {
    if (isAuthUnavailable(error)) {
      throw new Error(`session_unavailable:${authErrorCode(error)}`);
    }
    return { kind: "anonymous" };
  }

  const claims: VerifiedClaims = {
    userId: data.claims.sub,
    email: typeof data.claims.email === "string" ? data.claims.email : null,
    aal: data.claims.aal,
    amr: data.claims.amr,
  };

  const active = await activeRows(supabase, claims.userId);
  if (active.length === 0) return { kind: "none", claims };

  // The org names (for display/the chooser) and the employee row for the
  // cookie-selected (or only) organization don't depend on each other, so
  // they're fetched together instead of as two round trips.
  const cookieStore = await cookies();
  const selected = readOrgChoice(
    cookieStore.get(COOKIE.org)?.value,
    claims.userId,
    env.FLOW_COOKIE_SECRET,
  );
  const candidateOrganizationId =
    active.length === 1
      ? active[0]!.organization_id
      : (active.find((row) => row.organization_id === selected)?.organization_id ??
        null);

  const [organizationsResult, employeeResult] = await Promise.all([
    supabase
      .from("organizations")
      .select("id, name")
      .in(
        "id",
        active.map((row) => row.organization_id),
      ),
    candidateOrganizationId === null
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from("employees")
          .select("id")
          .eq("organization_id", candidateOrganizationId)
          .eq("user_id", claims.userId)
          .eq("active", true)
          .maybeSingle(),
  ]);
  if (organizationsResult.error) {
    throw new Error(`organizations_unavailable:${organizationsResult.error.code}`);
  }
  if (employeeResult.error) {
    throw new Error(`employee_unavailable:${employeeResult.error.code}`);
  }

  const names = new Map(
    organizationsResult.data.map((org) => [org.id, org.name ?? ""]),
  );
  const memberships = toActiveMemberships(active, names);
  const choice = chooseMembership(memberships, selected);

  if (choice.kind === "none") return { kind: "none", claims };
  if (choice.kind === "choose") return { kind: "choose", claims, memberships };

  return {
    kind: "member",
    claims,
    membership: choice.membership,
    employeeId: employeeResult.data?.id ?? null,
    memberships,
  };
});

export function routingState(context: AuthContext): RoutingState {
  if (context.kind === "member") {
    return {
      kind: "member",
      role: context.membership.role,
      hasEmployee: context.employeeId !== null,
    };
  }
  return { kind: context.kind };
}

export type SignedInContext = Exclude<AuthContext, { kind: "anonymous" }>;
export type MemberContext = Extract<AuthContext, { kind: "member" }>;

/** Any signed-in user, with or without a membership. */
export async function requireSignedIn(): Promise<SignedInContext> {
  const context = await getAuthContext();
  if (context.kind === "anonymous") redirect("/login");
  return context;
}

/** `/app`: an active membership with an employee row. */
export async function requireEmployeeArea(): Promise<
  MemberContext & { employeeId: string }
> {
  const context = await getAuthContext();
  if (context.kind !== "member" || context.employeeId === null) {
    redirect(destinationFor(routingState(context)));
  }
  return context as MemberContext & { employeeId: string };
}

/** `/manage/beveiliging`: a privileged role, before MFA is checked. */
export async function requirePrivilegedRole(): Promise<MemberContext> {
  const context = await getAuthContext();
  if (context.kind !== "member" || !isPrivileged(context.membership.role)) {
    redirect(destinationFor(routingState(context)));
  }
  return context;
}

export async function hasVerifiedTotp(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) {
    // Not "no factor yet": that would offer somebody to set up what they have.
    if (isAuthUnavailable(error)) {
      throw new Error(`factors_unavailable:${authErrorCode(error)}`);
    }
    return false;
  }
  return data.totp.some((factor) => factor.status === "verified");
}

/** The pure `/manage` decision for the current request. */
export async function manageGate(context: MemberContext): Promise<ManageGate> {
  const cookieStore = await cookies();
  const now = Date.now();
  const input = {
    aal: context.claims.aal,
    amr: context.claims.amr,
    lastActivityAt: readActivity(
      cookieStore.get(COOKIE.activity)?.value,
      context.claims.userId,
      env.FLOW_COOKIE_SECRET,
      now,
    ),
    nowSeconds: Math.floor(now / 1000),
  };
  // Only look up factors when the answer matters (aal1 sessions).
  const hasVerifiedFactor = input.aal === "aal2" ? true : await hasVerifiedTotp();
  return decideManageAccess({ ...input, hasVerifiedFactor });
}

/**
 * Does the database still treat the caller as privileged here (fresh MFA, a live
 * session, an active membership)? One round trip per request: cache() shares it
 * between the layout and the page, which render at the same time. Null when it
 * could not be asked.
 */
export const loadPrivilegedCheck = cache(
  async (organizationId: string): Promise<boolean | null> => {
    try {
      return await amPrivileged(await createClient(), { organizationId });
    } catch (error) {
      // No PII: the error code is enough to investigate.
      console.error("am_privileged_failed", (error as { code?: string }).code);
      return null;
    }
  },
);

/**
 * A manager whose sessions were ended elsewhere keeps a valid JWT for a while, but the
 * database no longer lets them read anything privileged. Send them to sign out with a
 * notice instead of showing an empty team. Cookies cannot be changed while rendering,
 * so the sign-out itself happens in the `/auth/afgemeld` route.
 */
export function enforceLivePrivilegedSession(
  context: MemberContext,
  privileged: boolean | null,
): void {
  if (decideSessionCheck({ aal: context.claims.aal, privileged }) === "sign_out") {
    redirect(SIGNED_OUT_PATH);
  }
}

/**
 * `/manage/**` without the live-session check: a privileged role with fresh MFA and
 * recent activity. The layout uses this so it can run the check next to its own reads.
 */
export async function requireManagerGate(): Promise<MemberContext> {
  const context = await requirePrivilegedRole();
  const gate = await manageGate(context);
  if (gate.kind === "enroll") redirect("/manage/beveiliging/instellen");
  if (gate.kind === "verify") redirect("/manage/beveiliging/controle");
  return context;
}

/** `/manage/**`: a privileged role with fresh MFA, recent activity and a live session. */
export async function requireManager(): Promise<MemberContext> {
  const context = await requireManagerGate();
  enforceLivePrivilegedSession(
    context,
    await loadPrivilegedCheck(context.membership.organizationId),
  );
  return context;
}
