import { brusselsDayKey } from "@cloxa/domain";
import { t } from "@cloxa/i18n";

import { getAuthContext, loadPrivilegedCheck, manageGate } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { downloadHeaders } from "@/lib/exports/download";
import { parseListParams } from "@/lib/list/filter-state";
import {
  firstMonday,
  planWeeks,
  TEAM_PLAN_SPEC,
  teamPlanCsv,
} from "@/lib/schedule/team-plan";
import { loadTeamPlan } from "@/lib/schedule/team-plan-load";
import { LONG_CALL_TIMEOUT_MS } from "@/lib/supabase/fetch";
import { createClient } from "@/lib/supabase/server";

function refuse(): Response {
  return new Response(t("exports.downloadDenied"), {
    status: 403,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * The team's schedule for Excel, with the same choices as the page. A route handler is a
 * public endpoint, so the /manage checks are repeated; what is in it is what this
 * manager may read (RLS).
 */
export async function GET(request: Request): Promise<Response> {
  const context = await getAuthContext();
  if (context.kind !== "member" || context.membership.role === "employee") {
    return refuse();
  }
  if ((await manageGate(context)).kind !== "ok") return refuse();
  // A session that was ended elsewhere: refuse, not a file that looks like an empty plan.
  if ((await loadPrivilegedCheck(context.membership.organizationId)) !== true) {
    return refuse();
  }

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const values = parseListParams(TEAM_PLAN_SPEC, params);
  const weeks = planWeeks(
    firstMonday(params["vanaf"], brusselsDayKey(nowMs())),
    values,
  );
  const plan = await loadTeamPlan(
    await createClient({ timeoutMs: LONG_CALL_TIMEOUT_MS }),
    context.membership.organizationId,
    values,
    weeks,
  );
  return new Response(teamPlanCsv(plan.people), {
    headers: downloadHeaders(
      `cloxa-rooster_${weeks[0]!.from}_${weeks.at(-1)!.to}.csv`,
      "csv",
    ),
  });
}
