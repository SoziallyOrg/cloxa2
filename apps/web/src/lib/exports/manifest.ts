/**
 * The files of a v2 export and the manifest that vouches for them (ADR 011).
 *
 * The JSON content is signed when the export is made. The two CSV files are
 * renderings of that content, made again on every download, so they carry no
 * signature of their own. The manifest closes the gap: a small JSON document
 * listing the sha256 of the JSON file and of both CSV files exactly as served,
 * plus the sha256 and key of the signed content, signed by the server's current
 * key when it is downloaded. Anyone can hash a file they hold and look it up.
 * Pure: signing happens in the route.
 */
import { z } from "zod";

import { canonicalJson } from "./canonical";
import type { ExportContentV2 } from "./content";
import { serializeCorrectionsCsv, serializeExportCsv } from "./csv";
import { exportFilename, jsonEnvelope, type DetachedSignature } from "./download";
import { sha256Hex } from "./signing";

/** Names the manifest document itself; never the same string as a content format. */
export const EXPORT_MANIFEST_FORMAT = "cloxa.export.manifest.v1";
/**
 * Version of the two CSV renderers (headers, columns, labels). Bump it with any
 * change to their output, so a manifest says which template made its hashes.
 * `verification.test.ts` freezes the output; changing it there is deliberate.
 */
export const EXPORT_CSV_TEMPLATE = "cloxa.export.csv.v1";

export interface ExportFile {
  readonly name: string;
  readonly body: string;
}

export interface V2ExportFiles {
  readonly json: ExportFile;
  readonly entriesCsv: ExportFile;
  readonly correctionsCsv: ExportFile;
}

/** The three files of a v2 export, byte for byte what each download serves. */
export function renderV2Files(input: {
  period: { from: string; to: string };
  contentText: string;
  content: ExportContentV2;
  signature: DetachedSignature;
}): V2ExportFiles {
  const { period, signature } = input;
  const name = (format: "csv" | "json" | "corrections_csv") =>
    exportFilename(period, signature.sha256Hex, format);
  return {
    json: { name: name("json"), body: jsonEnvelope(input.contentText, signature) },
    entriesCsv: { name: name("csv"), body: serializeExportCsv(input.content) },
    correctionsCsv: {
      name: name("corrections_csv"),
      body: serializeCorrectionsCsv(input.content),
    },
  };
}

function fileEntry(role: string, file: ExportFile) {
  const bytes = Buffer.from(file.body, "utf8");
  return { role, name: file.name, bytes: bytes.length, sha256: sha256Hex(bytes) };
}

/**
 * Canonical JSON of the manifest (the exact bytes to sign). Files are listed
 * by role, in a fixed order; keys are sorted by `canonicalJson`.
 */
export function manifestText(input: {
  exportId: string;
  formatVersion: string;
  period: { from: string; to: string };
  contentSha256Hex: string;
  contentKeyId: string;
  files: V2ExportFiles;
}): string {
  return canonicalJson({
    manifest_version: EXPORT_MANIFEST_FORMAT,
    content_format_version: input.formatVersion,
    csv_template: EXPORT_CSV_TEMPLATE,
    export_id: input.exportId,
    period: { from: input.period.from, to: input.period.to },
    content_sha256: input.contentSha256Hex,
    content_key_id: input.contentKeyId,
    files: [
      fileEntry("content_json", input.files.json),
      fileEntry("entries_csv", input.files.entriesCsv),
      fileEntry("corrections_csv", input.files.correctionsCsv),
    ],
  });
}

/**
 * The manifest as a verifier reads it. It has no `format_version`, and a
 * content document has no `manifest_version`: neither parses as the other.
 */
export const manifestSchema = z.strictObject({
  manifest_version: z.literal(EXPORT_MANIFEST_FORMAT),
  content_format_version: z.literal("cloxa.export.v2"),
  csv_template: z.string().min(1),
  export_id: z.uuid(),
  period: z.strictObject({ from: z.iso.date(), to: z.iso.date() }),
  content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  content_key_id: z.string().min(1),
  files: z.array(
    z.strictObject({
      role: z.enum(["content_json", "entries_csv", "corrections_csv"]),
      name: z.string().min(1),
      bytes: z.int().min(0),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
});
