/**
 * What a download hands out (ADR 011), as one pure function so every branch is
 * unit-tested: the route does access, the audited RPC and the integrity check,
 * then asks this for the body.
 *
 * - `json` is the stored signed bytes in their envelope, for every version. It
 *   is never parsed or re-rendered, so a later schema change cannot make a
 *   validly signed export undownloadable.
 * - `csv` and `corrections_csv` parse the content and render only that file.
 * - `manifest` renders all three files and is signed here, but only for an
 *   export whose stored signature is exactly `valid`: a manifest vouches for the
 *   files, so it never vouches for content we could not verify.
 * - A parse or render failure is a clean `render` result, not a thrown error.
 */
import {
  EXPORT_FORMAT_V2,
  exportContentSchema,
  exportContentV2Schema,
} from "./content";
import { serializeCorrectionsCsv, serializeExportCsv } from "./csv";
import {
  exportFilename,
  jsonEnvelope,
  type DetachedSignature,
  type ExportFormat,
} from "./download";
import { manifestText, renderV2Files } from "./manifest";
import type { SignatureCheck } from "./signing";
import { sha256Hex } from "./signing";

export interface StoredExportBytes {
  readonly id: string;
  readonly format_version: string;
  readonly period_from: string;
  readonly period_to: string;
  readonly content: string;
  readonly content_sha256_hex: string;
  readonly signature_hex: string;
  readonly signing_key_id: string;
}

export type ServeResult =
  | {
      readonly ok: true;
      readonly filename: string;
      readonly body: string;
      readonly format: ExportFormat;
    }
  | {
      readonly ok: false;
      readonly status: 404 | 409 | 500;
      readonly reason: "not_available" | "signature" | "render";
      /** For the server log: the kind of error (its class name), never its message. */
      readonly cause?: string;
    };

export function serveExport(input: {
  format: ExportFormat;
  stored: StoredExportBytes;
  signature: SignatureCheck;
  signManifest: (bytes: Uint8Array) => { keyId: string; signatureHex: string };
}): ServeResult {
  const { format, stored } = input;
  const period = { from: stored.period_from, to: stored.period_to };
  const detached: DetachedSignature = {
    sha256Hex: stored.content_sha256_hex,
    signatureHex: stored.signature_hex,
    keyId: stored.signing_key_id,
  };
  const name = (which: ExportFormat) =>
    exportFilename(period, stored.content_sha256_hex, which);
  const isV2 = stored.format_version === EXPORT_FORMAT_V2;

  if (format === "json") {
    return {
      ok: true,
      format,
      filename: name(format),
      body: jsonEnvelope(stored.content, detached),
    };
  }

  // The v2-only files do not exist for v1 (the RPC refuses them first).
  if (!isV2 && format !== "csv") {
    return { ok: false, status: 404, reason: "not_available" };
  }
  if (format === "manifest" && input.signature !== "valid") {
    return { ok: false, status: 409, reason: "signature" };
  }

  try {
    if (!isV2) {
      const content = exportContentSchema.parse(JSON.parse(stored.content));
      return {
        ok: true,
        format,
        filename: name(format),
        body: serializeExportCsv(content),
      };
    }
    const content = exportContentV2Schema.parse(JSON.parse(stored.content));
    if (format === "csv") {
      return {
        ok: true,
        format,
        filename: name(format),
        body: serializeExportCsv(content),
      };
    }
    if (format === "corrections_csv") {
      return {
        ok: true,
        format,
        filename: name(format),
        body: serializeCorrectionsCsv(content),
      };
    }
    const files = renderV2Files({
      period,
      contentText: stored.content,
      content,
      signature: detached,
    });
    const text = manifestText({
      exportId: stored.id,
      formatVersion: content.format_version,
      period,
      contentSha256Hex: stored.content_sha256_hex,
      contentKeyId: stored.signing_key_id,
      files,
    });
    const bytes = Buffer.from(text, "utf8");
    const signed = input.signManifest(bytes);
    return {
      ok: true,
      format,
      filename: name(format),
      body: jsonEnvelope(
        text,
        {
          sha256Hex: sha256Hex(bytes),
          signatureHex: signed.signatureHex,
          keyId: signed.keyId,
        },
        "manifest",
      ),
    };
  } catch (error) {
    return {
      ok: false,
      status: 500,
      reason: "render",
      cause: error instanceof Error ? error.name : "unknown",
    };
  }
}
