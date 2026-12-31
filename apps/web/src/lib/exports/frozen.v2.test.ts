/**
 * A frozen v2 export (ADR 011): the content, its deterministic Ed25519
 * signature, the sha256 of both rendered CSV files and the manifest text. The
 * CSV renderers and the manifest are part of what an export vouches for, so a
 * change to any of them must fail here and be made on purpose: change the
 * template (EXPORT_CSV_TEMPLATE) and refresh the frozen values together.
 */
import { createPrivateKey } from "node:crypto";

import { describe, expect, it } from "vitest";

import { canonicalJson } from "./canonical";
import { exportContentV2Schema } from "./content";
import { manifestText, renderV2Files } from "./manifest";
import { sha256Hex, signBytes } from "./signing";

const SEED = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const key = createPrivateKey({
  key: Buffer.from(`302e020100300506032b657004220420${SEED}`, "hex"),
  format: "der",
  type: "pkcs8",
});

const SITE = "20000000-0000-4000-8000-0000000000a1";
const EMPLOYEE = "40000000-0000-4000-8000-000000000001";
const CORRECTION = "c0000000-0000-4000-8000-000000000001";
const REJECTED = "c0000000-0000-4000-8000-000000000002";
const OLD = "e1000000-0000-4000-8000-000000000001";
const NEW = "e1000000-0000-4000-8000-000000000002";

const event = (id: string | null, utc: string, local: string) => ({
  id,
  type: "clock_out" as const,
  occurred_utc: utc,
  occurred_local: local,
  site_id: SITE,
  site_name: "Gent",
});

const content = exportContentV2Schema.parse({
  format_version: "cloxa.export.v2",
  organization_id: "10000000-0000-4000-8000-000000000001",
  created_by: "00000000-0000-4000-8000-000000000001",
  generated_at: "2026-10-01T08:00:00.000Z",
  period: { from: "2026-09-01", to: "2026-09-02", timezone: "Europe/Brussels" },
  site_ids: null,
  rows: [
    {
      day: "2026-09-01",
      employee_id: EMPLOYEE,
      employee_code: "A-1",
      employee_name: "Ann Peeters",
      shifts: [
        {
          site_id: SITE,
          site_name: "Gent",
          start_utc: "2026-09-01T06:00:00.000Z",
          end_utc: "2026-09-01T15:00:00.000Z",
          start_local: "2026-09-01T08:00:00+02:00",
          end_local: "2026-09-01T17:00:00+02:00",
          break_ms: 1800000,
          gross_ms: 32400000,
          net_ms: 30600000,
          edited: true,
          open: false,
          overnight: false,
          correction_ids: [CORRECTION],
        },
      ],
      planned_ms: 28800000,
      worked_net_ms: 30600000,
      deviation_ms: 1800000,
      edited: true,
    },
  ],
  corrections: [
    {
      id: CORRECTION,
      employee_id: EMPLOYEE,
      employee_code: "A-1",
      employee_name: "Ann Peeters",
      kind: "adjust",
      origin: "manager",
      requested_utc: "2026-09-02T07:00:00.000Z",
      requested_local: "2026-09-02T09:00:00+02:00",
      requested_by: { name: "Olivia Eigenaar", role: "owner" },
      reason: "Vergeten uit te klokken",
      decision: "approved",
      decided_utc: "2026-09-02T07:00:00.000Z",
      decided_local: "2026-09-02T09:00:00+02:00",
      decided_by: { name: "Olivia Eigenaar", role: "owner" },
      decision_note: null,
      changes: [
        {
          original: event(OLD, "2026-09-01T14:00:00.000Z", "2026-09-01T16:00:00+02:00"),
          new: event(NEW, "2026-09-01T15:00:00.000Z", "2026-09-01T17:00:00+02:00"),
        },
      ],
    },
    {
      id: REJECTED,
      employee_id: EMPLOYEE,
      employee_code: "A-1",
      employee_name: "Ann Peeters",
      kind: "adjust",
      origin: "employee",
      requested_utc: "2026-09-03T07:00:00.000Z",
      requested_local: "2026-09-03T09:00:00+02:00",
      requested_by: { name: "Ann Peeters", role: "employee" },
      reason: "=1+1",
      decision: "rejected",
      decided_utc: "2026-09-03T08:00:00.000Z",
      decided_local: "2026-09-03T10:00:00+02:00",
      decided_by: { name: "Olivia Eigenaar", role: "owner" },
      decision_note: "Klopt niet met de kiosk",
      changes: [
        {
          original: event(NEW, "2026-09-01T15:00:00.000Z", "2026-09-01T17:00:00+02:00"),
          new: event(null, "2026-09-01T16:00:00.000Z", "2026-09-01T18:00:00+02:00"),
        },
      ],
    },
  ],
});

const text = canonicalJson(content);
const signatureHex = signBytes(key, Buffer.from(text, "utf8")).toString("hex");
const signature = {
  sha256Hex: sha256Hex(Buffer.from(text, "utf8")),
  signatureHex,
  keyId: "test-2026",
};
const period = { from: "2026-09-01", to: "2026-09-02" };
const files = renderV2Files({ period, contentText: text, content, signature });
const manifest = manifestText({
  exportId: "a0000000-0000-4000-8000-000000000001",
  formatVersion: content.format_version,
  period,
  contentSha256Hex: signature.sha256Hex,
  contentKeyId: "test-2026",
  files,
});

const FROZEN = {
  contentSha256: "4526c45a6b0d0dc17ca0dc2e2a8657d581f85f6c18783811e924b1362de6a5d1",
  signatureHex:
    "8d7d7bacfbe27b2763265a3b7e8b985a07671531bbedbd3015fe0848a6da2b8520f1245d692def8ca74e232bfbb5b0658d40fd76823d9be1bfc98792d23d6c03",
  entriesCsvSha256: "10f56d5b8304b6cac3b279daf49bfebb98dbfae3da6745c239a0d5ff48b442a7",
  correctionsCsvSha256:
    "05d08d172ad615c12970c6d728963a054c0c01fb92c4d0f23a429e7ba71089f1",
  jsonFileSha256: "abfcc4f9c1f07d8439f9c1de60b476e41e1143550ea3a58197744b7fc4efabc2",
  manifest:
    '{"content_format_version":"cloxa.export.v2","content_key_id":"test-2026","content_sha256":"4526c45a6b0d0dc17ca0dc2e2a8657d581f85f6c18783811e924b1362de6a5d1","csv_template":"cloxa.export.csv.v1","export_id":"a0000000-0000-4000-8000-000000000001","files":[{"bytes":3172,"name":"cloxa-export_2026-09-01_2026-09-02_4526c45a6b0d.json","role":"content_json","sha256":"abfcc4f9c1f07d8439f9c1de60b476e41e1143550ea3a58197744b7fc4efabc2"},{"bytes":472,"name":"cloxa-export_2026-09-01_2026-09-02_4526c45a6b0d.csv","role":"entries_csv","sha256":"10f56d5b8304b6cac3b279daf49bfebb98dbfae3da6745c239a0d5ff48b442a7"},{"bytes":1275,"name":"cloxa-export-correcties_2026-09-01_2026-09-02_4526c45a6b0d.csv","role":"corrections_csv","sha256":"05d08d172ad615c12970c6d728963a054c0c01fb92c4d0f23a429e7ba71089f1"}],"manifest_version":"cloxa.export.manifest.v1","period":{"from":"2026-09-01","to":"2026-09-02"}}',
};

describe("frozen v2 export", () => {
  it("keeps its signed bytes and deterministic signature", () => {
    expect(signature.sha256Hex).toBe(FROZEN.contentSha256);
    expect(signatureHex).toBe(FROZEN.signatureHex);
  });

  it("renders the same CSV files and JSON envelope, byte for byte", () => {
    const hash = (body: string) => sha256Hex(Buffer.from(body, "utf8"));
    expect(hash(files.entriesCsv.body)).toBe(FROZEN.entriesCsvSha256);
    expect(hash(files.correctionsCsv.body)).toBe(FROZEN.correctionsCsvSha256);
    expect(hash(files.json.body)).toBe(FROZEN.jsonFileSha256);
  });

  it("makes the same manifest, which names its CSV template", () => {
    expect(manifest).toBe(FROZEN.manifest);
    expect(JSON.parse(manifest)).toMatchObject({ csv_template: "cloxa.export.csv.v1" });
  });

  it("guards a formula in free text in the rendered corrections file", () => {
    expect(files.correctionsCsv.body).toContain(";'=1+1;");
  });
});
