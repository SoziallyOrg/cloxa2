/**
 * Response bodies and headers for export downloads. Pure, so the exact bytes
 * people receive are unit-tested.
 */
import { SIGNATURE_ALGORITHM } from "./signing";

/**
 * `csv` and `json` exist for every export. `corrections_csv` (the correction
 * history) and `manifest` (the signed list of file hashes) only for v2.
 */
export type ExportFormat = "csv" | "json" | "corrections_csv" | "manifest";

export interface DetachedSignature {
  readonly sha256Hex: string;
  readonly signatureHex: string;
  readonly keyId: string;
}

/**
 * `{"content":<stored bytes>,"signature":{...}}`. The stored canonical text
 * is spliced in untouched, so `content` re-canonicalised with any RFC 8785
 * library gives back exactly the signed bytes. The manifest uses the same
 * envelope under the key `manifest`.
 */
export function jsonEnvelope(
  contentText: string,
  signature: DetachedSignature,
  key: "content" | "manifest" = "content",
): string {
  const block = {
    algorithm: SIGNATURE_ALGORITHM,
    keyId: signature.keyId,
    sha256: signature.sha256Hex,
    signature: Buffer.from(signature.signatureHex, "hex").toString("base64"),
  };
  return `{"${key}":${contentText},"signature":${JSON.stringify(block)}}`;
}

const FILENAME_STEMS: Record<
  ExportFormat,
  { stem: string; extension: "csv" | "json" }
> = {
  csv: { stem: "cloxa-export", extension: "csv" },
  json: { stem: "cloxa-export", extension: "json" },
  corrections_csv: { stem: "cloxa-export-correcties", extension: "csv" },
  manifest: { stem: "cloxa-export-controle", extension: "json" },
};

export function exportFilename(
  period: { from: string; to: string },
  sha256Hex: string,
  format: ExportFormat,
): string {
  const { stem, extension } = FILENAME_STEMS[format];
  return `${stem}_${period.from}_${period.to}_${sha256Hex.slice(0, 12)}.${extension}`;
}

export function downloadHeaders(filename: string, format: ExportFormat): HeadersInit {
  return {
    "Content-Type":
      FILENAME_STEMS[format].extension === "csv"
        ? "text/csv; charset=utf-8"
        : "application/json; charset=utf-8",
    // Filenames are ASCII by construction (dates, hex, fixed words).
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
}
