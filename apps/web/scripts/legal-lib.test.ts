import { describe, expect, it } from "vitest";

import { TO_FILL, type LegalDocument } from "../../../packages/i18n/src/legal.ts";
import { closedPreviewAllowed, legalGaps } from "./legal-lib.ts";

const company = {
  name: "Voorbeeld bv",
  kbo: "BE 0123.456.789",
  legalForm: "BV, RPR Brussel",
  address: "Straat 1, 1000 Brussel",
  email: "privacy@voorbeeld.test",
};
const page = (text: string): LegalDocument => ({
  title: "Privacyverklaring",
  updatedIso: "2026-12-28",
  updatedLabel: "28 december 2026",
  intro: "Intro",
  sections: [{ id: "a", heading: "A", blocks: [{ kind: "p", text }] }],
});
const ready = { status: "final", company, documents: [page("Klaar.")] } as const;

describe("legalGaps", () => {
  it("has nothing to say about final and complete texts", () => {
    expect(legalGaps(ready)).toEqual([]);
  });

  it("names a concept, missing company details and an open place in a text", () => {
    expect(legalGaps({ ...ready, status: "concept" })[0]).toContain("concept");
    expect(legalGaps({ ...ready, company: { ...company, kbo: TO_FILL } })[0]).toContain(
      "COMPANY",
    );
    expect(legalGaps({ ...ready, documents: [page(`Waar: ${TO_FILL}`)] })).toEqual([
      `Privacyverklaring: 1x ${TO_FILL}`,
    ]);
  });
});

describe("closedPreviewAllowed", () => {
  it("needs the switch and another address than the public one", () => {
    expect(closedPreviewAllowed(true, "https://preview.cloxa.app")).toBe(true);
    expect(closedPreviewAllowed(false, "https://preview.cloxa.app")).toBe(false);
    for (const url of ["https://cloxa.app", "https://www.cloxa.app/", "", undefined]) {
      expect(closedPreviewAllowed(true, url)).toBe(false);
    }
  });
});
