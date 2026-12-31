import { myDataExport, RpcError } from "@cloxa/db";
import { brusselsDayKey } from "@cloxa/domain";
import { t } from "@cloxa/i18n";

import { getAuthContext } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { downloadHeaders } from "@/lib/exports/download";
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
 * "Download al mijn gegevens (JSON)": the signed-in person's own data in every
 * organization where they are active, and where they left until anonymisation
 * (AVG art. 15, ADR 016). Outside the /app layout on purpose: someone who left their
 * only employer has no /app, but keeps this. Any signed-in login may ask; the RPC
 * works from auth.uid() only, decides what there is (42501 when nothing) and audits
 * the download per organization.
 */
export async function GET(): Promise<Response> {
  const context = await getAuthContext();
  if (context.kind === "anonymous") return refuse(403);

  let document;
  try {
    document = await myDataExport(
      await createClient({ timeoutMs: LONG_CALL_TIMEOUT_MS }),
    );
  } catch (error) {
    if (error instanceof RpcError && error.code === "42501") return refuse(403);
    if (error instanceof RpcError && error.message === "export_rate_limited") {
      return refuse(429, t("exports.selfRateLimited"));
    }
    throw error;
  }

  return new Response(JSON.stringify(document, null, 2), {
    headers: downloadHeaders(`mijn-gegevens_${brusselsDayKey(nowMs())}.json`, "json"),
  });
}
