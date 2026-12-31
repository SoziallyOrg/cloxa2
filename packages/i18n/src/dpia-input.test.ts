import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { privacyDocument } from "./legal";

const doc = readFileSync(
  new URL("../../../docs/dpia-input.md", import.meta.url),
  "utf8",
).replace(/\s+/g, " ");

function rowsOf(sectionId: string): readonly (readonly string[])[] {
  const section = privacyDocument.sections.find((s) => s.id === sectionId);
  const table = section?.blocks.find((b) => b.kind === "table");
  if (table?.kind !== "table") throw new Error(`no table in ${sectionId}`);
  return table.rows;
}

describe("docs/dpia-input.md", () => {
  it("keeps the sub-processors of the privacy statement", () => {
    for (const [name] of rowsOf("ontvangers")) {
      if (name === "Cloudflare Turnstile") continue; // public form only, named in prose
      expect(doc).toContain(name);
    }
  });

  it("keeps the retention of staff records and of the end of service", () => {
    const rows = rowsOf("bewaartermijn");
    for (const row of rows.filter(
      (r) =>
        r[0]?.startsWith("Gegevens van medewerkers") ||
        r[0]?.startsWith("Als een werkgever"),
    )) {
      expect(doc).toContain(row[1]);
    }
  });
});
