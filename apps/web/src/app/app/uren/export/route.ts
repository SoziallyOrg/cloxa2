import { recordSelfExport, RpcError } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import { getAuthContext } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { serializeExportCsv } from "@/lib/exports/csv";
import { downloadHeaders, selfExportFilename } from "@/lib/exports/download";
import { loadSnapshotInput } from "@/lib/exports/load";
import { selfExportRequest } from "@/lib/exports/route-decisions";
import { buildExportContent } from "@/lib/exports/snapshot";
import { LONG_CALL_TIMEOUT_MS } from "@/lib/supabase/fetch";
import { createClient } from "@/lib/supabase/server";

function refuse(
  status: number,
  message: string = t("exports.downloadDenied"),
): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * "Download mijn uren": the signed-in employee's own hours for one month,
 * built on the fly from their own rows (RLS: self only). Not stored or
 * signed; the download is audited first. Semicolon-separated UTF-8 with a
 * BOM (lib/exports/csv.ts), so Excel opens it with the accents intact.
 */
export async function GET(request: Request): Promise<Response> {
  const context = await getAuthContext();
  if (context.kind !== "member" || context.employeeId === null) return refuse(403);

  const now = nowMs();
  const selfRequest = selfExportRequest(
    new URL(request.url).searchParams.get("maand"),
    now,
  );
  if (!selfRequest.ok) return refuse(selfRequest.status);

  const { month, period } = selfRequest;
  const supabase = await createClient({ timeoutMs: LONG_CALL_TIMEOUT_MS });
  try {
    await recordSelfExport(supabase, {
      employeeId: context.employeeId,
      periodFrom: period.from,
      periodTo: period.to,
    });
  } catch (error) {
    if (error instanceof RpcError && error.message === "export_rate_limited") {
      return refuse(429, t("exports.selfRateLimited"));
    }
    throw error;
  }

  const source = await loadSnapshotInput(supabase, {
    organizationId: context.membership.organizationId,
    createdBy: context.claims.userId,
    generatedAt: now,
    period,
    siteIds: null,
    employeeIds: [context.employeeId],
  });
  const csv = serializeExportCsv(buildExportContent(source));
  return new Response(csv, {
    headers: downloadHeaders(
      selfExportFilename(context.membership.organizationName, month),
      "csv",
    ),
  });
}
