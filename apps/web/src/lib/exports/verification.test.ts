/**
 * Verification of stored exports across format versions (ADR 011). The v1
 * fixture below is frozen: the bytes, hash and signature were produced once
 * (Ed25519 with the fixed test key) and must verify and parse forever, as
 * exports made before v2 did. v2 content is signed and checked the same way:
 * the signature is over bytes, never over a version-specific structure.
 */
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";

import { describe, expect, it } from "vitest";

import { canonicalJson } from "./canonical";
import { exportContentSchema, type ExportContentV2 } from "./content";
import { serializeExportCsv } from "./csv";
import { jsonEnvelope } from "./download";
import { manifestText, renderV2Files } from "./manifest";
import { integrityVerdict } from "./route-decisions";
import {
  checkSignature,
  parseVerifyKeys,
  sha256Hex,
  signBytes,
  verifyBytes,
} from "./signing";

const SEED = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const PUBLIC_X = "PM0kHP_Js2GARLl9A22GFFk9iwF8NA8d7odzOFUXZUs";
const KEY_ID = "test-2026";

const V1_TEXT =
  '{"created_by":"00000000-0000-4000-8000-000000000001","format_version":"cloxa.export.v1","generated_at":"2026-10-01T08:00:00.000Z","organization_id":"10000000-0000-4000-8000-000000000001","period":{"from":"2026-09-01","timezone":"Europe/Brussels","to":"2026-09-02"},"rows":[{"day":"2026-09-01","deviation_ms":900000,"edited":true,"employee_code":"A-1","employee_id":"40000000-0000-4000-8000-000000000001","employee_name":"Ann Peeters","planned_ms":27900000,"shifts":[{"break_ms":1800000,"edited":true,"end_local":"2026-09-01T16:30:00+02:00","end_utc":"2026-09-01T14:30:00.000Z","gross_ms":30600000,"net_ms":28800000,"open":false,"overnight":false,"site_id":"20000000-0000-4000-8000-0000000000a1","site_name":"Gent","start_local":"2026-09-01T08:00:00+02:00","start_utc":"2026-09-01T06:00:00.000Z"}],"worked_net_ms":28800000}],"site_ids":null}';
const V1_SHA256 = "123ad0df35f9d1274f61c4c97785e8f3fd182117f4df6908e5f420a6ac2f1891";
const V1_SIGNATURE =
  "089520cb08bf363fbede44f74dffaa3914e87205bfc251ceb36403095b945397c4784797096b357450f565a1b9e7833ed21d7a9afb766894cc6fa22a4b5ec709";

const PKCS8_PREFIX = "302e020100300506032b657004220420";
const privateKey: KeyObject = createPrivateKey({
  key: Buffer.from(PKCS8_PREFIX + SEED, "hex"),
  format: "der",
  type: "pkcs8",
});
const keys = parseVerifyKeys(
  JSON.stringify([
    { kid: KEY_ID, publicKeyJwk: { kty: "OKP", crv: "Ed25519", x: PUBLIC_X } },
  ]),
);
if (keys === null) throw new Error("fixture key");

const check = (bytes: Uint8Array, signatureHex: string, keyId = KEY_ID) =>
  checkSignature({ bytes, signatureHex, keyId, keys, production: true });

describe("a v1 export stays verifiable as it was", () => {
  const bytes = Buffer.from(V1_TEXT, "utf8");

  it("matches its frozen hash and signature, with the published key", () => {
    expect(sha256Hex(bytes)).toBe(V1_SHA256);
    expect(check(bytes, V1_SIGNATURE)).toBe("valid");
    expect(
      integrityVerdict({
        storedSha256Hex: V1_SHA256,
        actualSha256Hex: sha256Hex(bytes),
        signature: check(bytes, V1_SIGNATURE),
      }),
    ).toEqual({ ok: true });
    // The fixed seed signs deterministically: the fixture is reproducible.
    expect(signBytes(privateKey, bytes).toString("hex")).toBe(V1_SIGNATURE);
    expect(
      verifyBytes(createPublicKey(privateKey), bytes, Buffer.from(V1_SIGNATURE, "hex")),
    ).toBe(true);
  });

  it("is refused as soon as one byte changes", () => {
    const tampered = Buffer.from(
      V1_TEXT.replace('"edited":true', '"edited":false'),
      "utf8",
    );
    expect(check(tampered, V1_SIGNATURE)).toBe("invalid");
    expect(
      integrityVerdict({
        storedSha256Hex: V1_SHA256,
        actualSha256Hex: sha256Hex(tampered),
        signature: "invalid",
      }),
    ).toMatchObject({ ok: false, reason: "hash" });
  });

  it("still parses as v1, re-canonicalises to the signed bytes and renders its CSV", () => {
    const parsed = exportContentSchema.parse(JSON.parse(V1_TEXT));
    expect(parsed.format_version).toBe("cloxa.export.v1");
    expect(canonicalJson(parsed)).toBe(V1_TEXT);
    const csv = serializeExportCsv(parsed);
    // v1 keeps its columns: no correction-id column.
    expect(csv.split("\r\n")[0]?.endsWith(";Aangepast;Nog bezig")).toBe(true);
    expect(
      JSON.parse(
        jsonEnvelope(V1_TEXT, {
          sha256Hex: V1_SHA256,
          signatureHex: V1_SIGNATURE,
          keyId: KEY_ID,
        }),
      ),
    ).toMatchObject({ content: { format_version: "cloxa.export.v1" } });
  });

  it("does not accept v2-only keys in a v1 document, nor v1 shifts in v2", () => {
    const withCorrections = { ...JSON.parse(V1_TEXT), corrections: [] };
    expect(() => exportContentSchema.parse(withCorrections)).toThrow();
    const asV2 = {
      ...JSON.parse(V1_TEXT),
      format_version: "cloxa.export.v2",
      corrections: [],
    };
    expect(() => exportContentSchema.parse(asV2)).toThrow();
  });
});

const CORRECTION = "c0000000-0000-4000-8000-000000000001";

function v2Content(): ExportContentV2 {
  const v1 = JSON.parse(V1_TEXT) as {
    rows: { shifts: Record<string, unknown>[] }[];
  } & Record<string, unknown>;
  const rows = v1.rows.map((row) => ({
    ...row,
    shifts: row.shifts.map((shift) => ({ ...shift, correction_ids: [CORRECTION] })),
  }));
  return exportContentSchema.parse({
    ...v1,
    format_version: "cloxa.export.v2",
    rows,
    corrections: [
      {
        id: CORRECTION,
        employee_id: "40000000-0000-4000-8000-000000000001",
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
        changes: [],
      },
    ],
  }) as ExportContentV2;
}

describe("a v2 export", () => {
  const content = v2Content();
  const text = canonicalJson(content);
  const bytes = Buffer.from(text, "utf8");
  const signatureHex = signBytes(privateKey, bytes).toString("hex");

  it("verifies with the same code and key ring as v1", () => {
    expect(check(bytes, signatureHex)).toBe("valid");
    expect(exportContentSchema.parse(JSON.parse(text))).toEqual(content);
    expect(canonicalJson(JSON.parse(text))).toBe(text);
  });

  it("is refused when the history is edited, a signature is swapped or the key is unknown", () => {
    const tampered = Buffer.from(
      text.replace("Vergeten uit te klokken", "Niets aan de hand"),
      "utf8",
    );
    expect(check(tampered, signatureHex)).toBe("invalid");
    expect(check(bytes, V1_SIGNATURE)).toBe("invalid");
    expect(check(bytes, signatureHex, "other-key")).toBe("unknown_key");
  });

  it("is refused by the verifier when a shift leaves out its correction references", () => {
    const withoutReferences = JSON.parse(text) as {
      rows: { shifts: Record<string, unknown>[] }[];
    };
    delete withoutReferences.rows[0]?.shifts[0]?.["correction_ids"];
    expect(() => exportContentSchema.parse(withoutReferences)).toThrow();
  });

  describe("and its manifest", () => {
    const signature = { sha256Hex: sha256Hex(bytes), signatureHex, keyId: KEY_ID };
    const period = { from: "2026-09-01", to: "2026-09-02" };
    const files = renderV2Files({ period, contentText: text, content, signature });
    const manifest = manifestText({
      exportId: "a0000000-0000-4000-8000-000000000001",
      formatVersion: content.format_version,
      period,
      contentSha256Hex: signature.sha256Hex,
      contentKeyId: KEY_ID,
      files,
    });
    const manifestBytes = Buffer.from(manifest, "utf8");
    const manifestSignature = signBytes(privateKey, manifestBytes);

    it("lists the hash of each file exactly as served, and the signed content", () => {
      const parsed = JSON.parse(manifest) as {
        content_sha256: string;
        files: { role: string; name: string; sha256: string; bytes: number }[];
      };
      expect(parsed.content_sha256).toBe(signature.sha256Hex);
      expect(parsed.files.map((file) => file.role)).toEqual([
        "content_json",
        "entries_csv",
        "corrections_csv",
      ]);
      const served = [files.json, files.entriesCsv, files.correctionsCsv];
      parsed.files.forEach((file, index) => {
        const body = Buffer.from(served[index]?.body ?? "", "utf8");
        expect(file.sha256).toBe(sha256Hex(body));
        expect(file.bytes).toBe(body.length);
        expect(file.name).toBe(served[index]?.name);
      });
      expect(files.correctionsCsv.name).toBe(
        `cloxa-export-correcties_2026-09-01_2026-09-02_${signature.sha256Hex.slice(0, 12)}.csv`,
      );
    });

    it("is signed bytes: the signature verifies, and any edit of a listed hash breaks it", () => {
      expect(
        verifyBytes(createPublicKey(privateKey), manifestBytes, manifestSignature),
      ).toBe(true);
      const tampered = Buffer.from(
        manifest.replace(/"sha256":"[0-9a-f]{8}/, '"sha256":"00000000'),
        "utf8",
      );
      expect(
        verifyBytes(createPublicKey(privateKey), tampered, manifestSignature),
      ).toBe(false);
    });

    it("is deterministic: the same export renders the same manifest", () => {
      const again = manifestText({
        exportId: "a0000000-0000-4000-8000-000000000001",
        formatVersion: content.format_version,
        period,
        contentSha256Hex: signature.sha256Hex,
        contentKeyId: KEY_ID,
        files: renderV2Files({ period, contentText: text, content, signature }),
      });
      expect(again).toBe(manifest);
    });

    it("sits in the same envelope as the content, under its own key", () => {
      const envelope = jsonEnvelope(
        manifest,
        {
          sha256Hex: sha256Hex(manifestBytes),
          signatureHex: manifestSignature.toString("hex"),
          keyId: KEY_ID,
        },
        "manifest",
      );
      expect(envelope.startsWith(`{"manifest":${manifest},`)).toBe(true);
      expect(
        canonicalJson((JSON.parse(envelope) as { manifest: unknown }).manifest),
      ).toBe(manifest);
    });
  });
});
