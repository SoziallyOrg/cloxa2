import { redirect } from "next/navigation";

import { amPrivileged } from "@cloxa/db";

import { getAuthContext } from "@/lib/auth/context";
import { clearAllCloxaCookies } from "@/lib/auth/server-cookies";
import { isPrivileged } from "@/lib/auth/routing";
import { decideSessionCheck, SIGNED_OUT_LOGIN_PATH } from "@/lib/auth/session-check";
import { createClient } from "@/lib/supabase/server";

/**
 * Where /manage sends a manager whose session was ended elsewhere (P45). Cookies
 * cannot be changed while a page renders, so the local sign-out happens here.
 *
 * A GET that signs out could be used to log someone out from another site, so it acts
 * only when the database itself says this person is no longer privileged. In every
 * other case it just sends them on.
 */
export async function GET(): Promise<Response> {
  const context = await getAuthContext();
  if (context.kind === "anonymous") redirect("/login");

  if (context.kind === "member" && isPrivileged(context.membership.role)) {
    const supabase = await createClient();
    let privileged: boolean | null = null;
    try {
      privileged = await amPrivileged(supabase, {
        organizationId: context.membership.organizationId,
      });
    } catch {
      // Could not ask: do not sign anyone out on a guess.
    }

    if (decideSessionCheck({ aal: context.claims.aal, privileged }) === "sign_out") {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      // The session is already gone on the server, so an error here is expected.
      if (error) console.error("sign_out_failed", "local", error.code ?? error.status);
      await clearAllCloxaCookies();
      redirect(SIGNED_OUT_LOGIN_PATH);
    }
  }

  redirect("/start");
}
