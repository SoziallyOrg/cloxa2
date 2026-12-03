import { redirect } from "next/navigation";

import { getAuthContext, routingState } from "@/lib/auth/context";
import { loadPendingInvitations } from "@/lib/auth/pending-invitations";
import { destinationFor } from "@/lib/auth/routing";
import { createClient } from "@/lib/supabase/server";

/**
 * Post-login router: sends each person to the one place that fits their role.
 * Someone who already works somewhere and has an invitation waiting answers it
 * first (the chooser), because a second organization is never joined silently.
 */
export default async function StartPage() {
  const context = await getAuthContext();
  if (context.kind === "member" || context.kind === "choose") {
    const pending = await loadPendingInvitations(await createClient());
    if (pending.length > 0) redirect("/kies-organisatie");
  }
  redirect(destinationFor(routingState(context)));
}
