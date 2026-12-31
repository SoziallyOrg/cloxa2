import { describe, expect, it } from "vitest";

import { canonicalJson } from "./canonical";
import {
  downloadHeaders,
  exportFilename,
  jsonEnvelope,
  orgSlug,
  selfExportFilename,
} from "./download";

describe("jsonEnvelope", () => {
  const content = canonicalJson({ rows: [{ day: "2026-09-01" }], format_version: "x" });
  const envelope = jsonEnvelope(content, {
    sha256Hex: "ab".repeat(32),
    signatureHex: "01".repeat(64),
    keyId: "prod-1",
  });

  it("carries the stored bytes untouched, so re-canonicalising gives them back", () => {
    const parsed = JSON.parse(envelope) as { content: unknown };
    expect(canonicalJson(parsed.content)).toBe(content);
    expect(envelope.startsWith(`{"content":${content},`)).toBe(true);
  });

  it("adds a detached Ed25519 signature block", () => {
    const parsed = JSON.parse(envelope) as { signature: Record<string, string> };
    expect(parsed.signature).toEqual({
      algorithm: "Ed25519",
      keyId: "prod-1",
      sha256: "ab".repeat(32),
      signature: Buffer.from("01".repeat(64), "hex").toString("base64"),
    });
  });
});

describe("jsonEnvelope for a manifest", () => {
  it("uses the manifest key and the same signature block", () => {
    const text = canonicalJson({ files: [] });
    const envelope = jsonEnvelope(
      text,
      { sha256Hex: "ab".repeat(32), signatureHex: "01".repeat(64), keyId: "prod-1" },
      "manifest",
    );
    expect(envelope.startsWith(`{"manifest":${text},`)).toBe(true);
    expect(JSON.parse(envelope)).toHaveProperty("signature.keyId", "prod-1");
  });
});

describe("v2 file names and types", () => {
  const period = { from: "2026-09-01", to: "2026-09-30" };
  const hash = "0123456789abcdef".repeat(4);

  it("name the corrections file and the manifest, and keep csv and json as they were", () => {
    expect(exportFilename(period, hash, "json")).toBe(
      "cloxa-export_2026-09-01_2026-09-30_0123456789ab.json",
    );
    expect(exportFilename(period, hash, "corrections_csv")).toBe(
      "cloxa-export-correcties_2026-09-01_2026-09-30_0123456789ab.csv",
    );
    expect(exportFilename(period, hash, "manifest")).toBe(
      "cloxa-export-controle_2026-09-01_2026-09-30_0123456789ab.json",
    );
  });

  it("serve the corrections file as csv and the manifest as json", () => {
    expect(downloadHeaders("x.csv", "corrections_csv")).toMatchObject({
      "Content-Type": "text/csv; charset=utf-8",
    });
    expect(downloadHeaders("x.json", "manifest")).toMatchObject({
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    });
  });
});

describe("download headers", () => {
  it("names the file after the period and hash, and never caches", () => {
    const filename = exportFilename(
      { from: "2026-09-01", to: "2026-09-30" },
      "0123456789abcdef".repeat(4),
      "csv",
    );
    expect(filename).toBe("cloxa-export_2026-09-01_2026-09-30_0123456789ab.csv");
    expect(downloadHeaders(filename, "csv")).toMatchObject({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    });
  });
});

describe("orgSlug", () => {
  it("drops accents and joins words with dashes", () => {
    expect(orgSlug("Bakkerij Één & Zn")).toBe("bakkerij-een-zn");
    expect(orgSlug("  Café Sint-Jozef bvba ")).toBe("cafe-sint-jozef-bvba");
  });

  it("only ever returns [a-z0-9-], so a name cannot break the header", () => {
    const slug = orgSlug('Evil"; filename="x.exe"\r\nSet-Cookie: a=b');
    expect(slug).toBe("evil-filename-x-exe-set-cookie-a-b");
    expect(slug).toMatch(/^[a-z0-9-]*$/);
  });

  it("is at most 40 characters and never ends on a dash", () => {
    const slug = orgSlug(`${"a".repeat(39)} bcd`);
    expect(slug).toBe("a".repeat(39));
    expect(orgSlug("x".repeat(80))).toHaveLength(40);
  });

  it("is empty when nothing usable is left", () => {
    expect(orgSlug("")).toBe("");
    expect(orgSlug("★ ★ ★")).toBe("");
  });
});

describe("selfExportFilename", () => {
  it("names the employer and the month", () => {
    expect(selfExportFilename("Bakkerij Één & Zn", "2026-11")).toBe(
      "mijn-uren_bakkerij-een-zn_2026-11.csv",
    );
  });

  it("falls back to the old name without a usable organization name", () => {
    expect(selfExportFilename("★", "2026-11")).toBe("mijn-uren_2026-11.csv");
  });

  it("stays safe inside Content-Disposition", () => {
    const filename = selfExportFilename('A"\r\nX-Evil: 1', "2026-11");
    expect(downloadHeaders(filename, "csv")).toMatchObject({
      "Content-Disposition": 'attachment; filename="mijn-uren_a-x-evil-1_2026-11.csv"',
    });
  });
});
