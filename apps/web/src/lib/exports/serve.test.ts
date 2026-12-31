import { describe, expect, it, vi } from "vitest";

import { canonicalJson } from "./canonical";
import { exportContentSchema } from "./content";
import { manifestSchema } from "./manifest";
import { downloadRpcFailureStatus } from "./route-decisions";
import { serveExport, type StoredExportBytes } from "./serve";
import { sha256Hex } from "./signing";

const V2_CONTENT = canonicalJson({
  format_version: "cloxa.export.v2",
  organization_id: "10000000-0000-4000-8000-000000000001",
  created_by: "00000000-0000-4000-8000-000000000001",
  generated_at: "2026-10-01T08:00:00.000Z",
  period: { from: "2026-09-01", to: "2026-09-02", timezone: "Europe/Brussels" },
  site_ids: null,
  rows: [],
  corrections: [],
});
// Signed bytes that a future, stricter schema would refuse to parse.
const UNPARSEABLE = '{"format_version":"cloxa.export.v2","something_new":1}';

function stored(content: string, version = "cloxa.export.v2"): StoredExportBytes {
  return {
    id: "a0000000-0000-4000-8000-000000000001",
    format_version: version,
    period_from: "2026-09-01",
    period_to: "2026-09-02",
    content,
    content_sha256_hex: sha256Hex(Buffer.from(content, "utf8")),
    signature_hex: "01".repeat(64),
    signing_key_id: "prod-1",
  };
}

type Signer = (bytes: Uint8Array) => { keyId: string; signatureHex: string };
const sign = () =>
  vi.fn<Signer>(() => ({ keyId: "prod-1", signatureHex: "02".repeat(64) }));

describe("serveExport", () => {
  it("serves the signed JSON of any version without parsing it", () => {
    for (const [content, version] of [
      [UNPARSEABLE, "cloxa.export.v2"],
      ["not even json", "cloxa.export.v1"],
    ] as const) {
      const signManifest = sign();
      const result = serveExport({
        format: "json",
        stored: stored(content, version),
        signature: "valid",
        signManifest,
      });
      expect(result).toMatchObject({ ok: true, format: "json" });
      if (result.ok)
        expect(result.body.startsWith(`{"content":${content},`)).toBe(true);
      expect(signManifest).not.toHaveBeenCalled();
    }
  });

  it("serves the JSON even when the signature is only unverifiable (as before)", () => {
    expect(
      serveExport({
        format: "json",
        stored: stored(V2_CONTENT),
        signature: "unverifiable",
        signManifest: sign(),
      }).ok,
    ).toBe(true);
  });

  it("renders only the requested CSV, and never signs for it", () => {
    const signManifest = sign();
    for (const format of ["csv", "corrections_csv"] as const) {
      const result = serveExport({
        format,
        stored: stored(V2_CONTENT),
        signature: "valid",
        signManifest,
      });
      expect(result).toMatchObject({ ok: true, format });
      if (result.ok) expect(result.body.startsWith("﻿")).toBe(true);
    }
    expect(signManifest).not.toHaveBeenCalled();
  });

  it("turns a content that no longer parses into a clean failure, not a throw", () => {
    for (const format of ["csv", "corrections_csv", "manifest"] as const) {
      expect(
        serveExport({
          format,
          stored: stored(UNPARSEABLE),
          signature: "valid",
          signManifest: sign(),
        }),
      ).toEqual({ ok: false, status: 500, reason: "render", cause: "ZodError" });
    }
  });

  describe("the manifest", () => {
    it("is signed only for content whose stored signature is valid", () => {
      for (const signature of ["unverifiable", "invalid", "unknown_key"] as const) {
        const signManifest = sign();
        expect(
          serveExport({
            format: "manifest",
            stored: stored(V2_CONTENT),
            signature,
            signManifest,
          }),
        ).toEqual({ ok: false, status: 409, reason: "signature" });
        expect(signManifest).not.toHaveBeenCalled();
      }
    });

    it("lists the three files and is signed once, over its own bytes", () => {
      const signManifest = sign();
      const result = serveExport({
        format: "manifest",
        stored: stored(V2_CONTENT),
        signature: "valid",
        signManifest,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(signManifest).toHaveBeenCalledTimes(1);
      const envelope = JSON.parse(result.body) as {
        manifest: unknown;
        signature: { sha256: string };
      };
      const manifest = manifestSchema.parse(envelope.manifest);
      expect(manifest.files.map((file) => file.role)).toEqual([
        "content_json",
        "entries_csv",
        "corrections_csv",
      ]);
      const signedBytes = signManifest.mock.calls[0]?.[0] ?? new Uint8Array();
      expect(Buffer.from(signedBytes).toString("utf8")).toBe(
        canonicalJson(envelope.manifest),
      );
      expect(envelope.signature.sha256).toBe(sha256Hex(signedBytes));
    });

    it("cannot be mistaken for a content document, nor the other way round", () => {
      const result = serveExport({
        format: "manifest",
        stored: stored(V2_CONTENT),
        signature: "valid",
        signManifest: sign(),
      });
      if (!result.ok) throw new Error("manifest");
      const { manifest } = JSON.parse(result.body) as { manifest: unknown };
      expect(() => exportContentSchema.parse(manifest)).toThrow();
      expect(() => manifestSchema.parse(JSON.parse(V2_CONTENT))).toThrow();
    });
  });

  it("has no corrections file or manifest for a v1 export", () => {
    for (const format of ["corrections_csv", "manifest"] as const) {
      expect(
        serveExport({
          format,
          stored: stored("{}", "cloxa.export.v1"),
          signature: "valid",
          signManifest: sign(),
        }),
      ).toEqual({ ok: false, status: 404, reason: "not_available" });
    }
  });
});

describe("downloadRpcFailureStatus", () => {
  it("maps a refused scope (42501) and a v2-only file of a v1 export (22023) to 404", () => {
    expect(downloadRpcFailureStatus("42501")).toBe(404);
    expect(downloadRpcFailureStatus("22023")).toBe(404);
    expect(downloadRpcFailureStatus("PGRST")).toBeNull();
    expect(downloadRpcFailureStatus("54000")).toBeNull();
  });
});
