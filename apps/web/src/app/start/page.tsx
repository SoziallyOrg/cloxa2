import { redirect } from "next/navigation";

import { getAuthContext, routingState } from "@/lib/auth/context";
import { destinationFor } from "@/lib/auth/routing";

/**
 * Post-login router: sends each person to the one place that fits their role.
 * A waiting invitation never decides this: it shows as a notice in /app and
 * /manage, and the person answers it in the chooser whenever they want.
 */
export default async function StartPage() {
  redirect(destinationFor(routingState(await getAuthContext())));
}
