import {
  recordExportDownload,
  recordExportIntegrityFailure,
  RpcError,
} from "@cloxa/db";
import { t } from "@cloxa/i18n";
import { z } from "zod";

import { getAuthContext, manageGate } from "@/lib/auth/context";
import { isPrivileged } from "@/lib/auth/routing";
import { downloadHeaders, type ExportFormat } from "@/lib/exports/download";
import {
  auditIntegrityReason,
  downloadAccess,
  downloadRpcFailureStatus,
  integrityVerdict,
} from "@/lib/exports/route-decisions";
import { serveExport } from "@/lib/exports/serve";
import { checkExportSignature, signExportContent } from "@/lib/exports/sign";
import { KEY_ID_PATTERN, sha256Hex } from "@/lib/exports/signing";
import { reportOpsFailure } from "@/lib/monitoring/report";
import { LONG_CALL_TIMEOUT_MS } from "@/lib/supabase/fetch";
import { createClient } from "@/lib/supabase/server";

/** URL segment -> format. `correcties` and `controle` exist for v2 exports only. */
const FORMATS = {
  csv: "csv",
  json: "json",
  correcties: "corrections_csv",
  controle: "manifest",
} as const satisfies Record<string, ExportFormat>;

const paramsSchema = z.strictObject({
  id: z.uuid(),
  format: z.enum(["csv", "json", "correcties", "controle"]),
});

function refuse(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * A route handler is a public endpoint: the /manage layout does not run
 * here, so the privileged-session checks are repeated before anything else.
 * The download RPC writes the audit row before it hands over the content,
 * and only for an export of the organization selected in the app.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; format: string }> },
): Promise<Response> {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return refuse(404, t("exports.downloadDenied"));

  const context = await getAuthContext();
  const member = context.kind === "member" ? context : null;
  const privileged = member !== null && isPrivileged(member.membership.role);
  const gateOk =
    member !== null && privileged && (await manageGate(member)).kind === "ok";
  if (member === null || downloadAccess({ member: true, privileged, gateOk }) === 403) {
    return refuse(403, t("exports.downloadDenied"));
  }
  const organizationId = member.membership.organizationId;

  const format = FORMATS[parsed.data.format];
  const supabase = await createClient({ timeoutMs: LONG_CALL_TIMEOUT_MS });
  let stored;
  try {
    stored = await recordExportDownload(supabase, {
      organizationId,
      exportId: parsed.data.id,
      format,
    });
  } catch (error) {
    const status =
      error instanceof RpcError ? downloadRpcFailureStatus(error.code) : null;
    if (status !== null) return refuse(status, t("exports.downloadDenied"));
    throw error;
  }

  const bytes = Buffer.from(stored.content, "utf8");
  const signatureCheck = checkExportSignature(
    bytes,
    stored.signature_hex,
    stored.signing_key_id,
  );
  const verdict = integrityVerdict({
    storedSha256Hex: stored.content_sha256_hex,
    actualSha256Hex: sha256Hex(bytes),
    signature: signatureCheck,
  });
  if (!verdict.ok) {
    // The key id (a public label like `prod-2`), not the export id: enough to
    // tell a rotation mistake from tampering. HQ gets the reason only.
    console.error(
      "export_integrity_failed",
      verdict.reason,
      KEY_ID_PATTERN.test(stored.signing_key_id) ? stored.signing_key_id : "malformed",
    );
    void reportOpsFailure("export_integrity", verdict.reason);
    try {
      await recordExportIntegrityFailure(supabase, {
        organizationId,
        exportId: stored.id,
        reason: auditIntegrityReason(verdict.reason),
      });
    } catch (error) {
      console.error("export_integrity_audit_failed", (error as { code?: string }).code);
    }
    return refuse(verdict.status, t("exports.downloadIntegrity"));
  }

  const served = serveExport({
    format,
    stored,
    signature: signatureCheck,
    signManifest: signExportContent,
  });
  if (!served.ok) {
    if (served.reason === "render") {
      // The download is already audited; say so plainly instead of a bare 500.
      console.error("export_render_failed", stored.id, served.cause ?? null);
      return refuse(500, t("exports.downloadFailed"));
    }
    return refuse(
      served.status,
      t(served.status === 409 ? "exports.downloadIntegrity" : "exports.downloadDenied"),
    );
  }
  return new Response(served.body, {
    headers: downloadHeaders(served.filename, served.format),
  });
}
