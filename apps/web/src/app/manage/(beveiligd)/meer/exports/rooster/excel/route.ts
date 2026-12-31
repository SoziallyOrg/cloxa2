import { recordScheduleExport, RpcError } from "@cloxa/db";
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

function refuse(status = 403, message = t("exports.downloadDenied")): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * The team's schedule for Excel, with the same choices as the page. A route handler is a
 * public endpoint, so the /manage checks are repeated; what is in it is what this
 * manager may read (RLS). Every download is in the activity log: no row, no file.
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
  const organizationId = context.membership.organizationId;
  const periodFrom = weeks[0]!.from;
  const periodTo = weeks.at(-1)!.to;
  const supabase = await createClient({ timeoutMs: LONG_CALL_TIMEOUT_MS });
  // Before the row: a file that could not be made is no download.
  const plan = await loadTeamPlan(supabase, organizationId, values, weeks);
  const csv = teamPlanCsv(plan.people);
  try {
    await recordScheduleExport(supabase, {
      organizationId,
      periodFrom,
      periodTo,
      siteId: values.site ?? null,
      employeeId: values.persoon ?? null,
      statute: values.statuut ?? null,
    });
  } catch (error) {
    if (error instanceof RpcError && error.message === "export_rate_limited") {
      return refuse(429, t("exports.selfRateLimited"));
    }
    if (error instanceof RpcError && error.code === "42501") return refuse();
    throw error;
  }
  return new Response(csv, {
    headers: downloadHeaders(`cloxa-rooster_${periodFrom}_${periodTo}.csv`, "csv"),
  });
}
