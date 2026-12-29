import { describe, expect, it } from "vitest";

import {
  COMPANY,
  DPA_VERSION,
  dpaDocument,
  filledCompany,
  LEGAL_STATUS,
  privacyDocument,
  termsDocument,
  TO_FILL,
  type LegalDocument,
} from "./legal";

const documents = [privacyDocument, termsDocument, dpaDocument];

/** Where `[in te vullen]` is still left, as "<document> › <section>: <text>". */
function placeholdersIn(docs: readonly LegalDocument[]): string[] {
  const found: string[] = [];
  for (const doc of docs) {
    const texts = [doc.title, doc.intro, doc.version ?? ""];
    for (const section of doc.sections) {
      const where = `${doc.title} › ${section.heading}`;
      const sectionTexts = [section.heading];
      for (const block of section.blocks) {
        switch (block.kind) {
          case "p":
            sectionTexts.push(block.text);
            break;
          case "list":
            sectionTexts.push(...block.items);
            break;
          case "table":
            sectionTexts.push(...block.head, ...block.rows.flat());
            break;
          case "form":
            // A template to fill in per customer (parties, signatures): it
            // renders empty lines, so it is checked too and must stay clean.
            sectionTexts.push(block.title, ...block.fields);
            break;
        }
      }
      for (const text of sectionTexts) {
        if (text.includes(TO_FILL)) found.push(`${where}: ${text}`);
      }
    }
    for (const text of texts) {
      if (text.includes(TO_FILL)) found.push(`${doc.title}: ${text}`);
    }
  }
  return found;
}

describe("legal status", () => {
  it("is final only when nothing is left to fill in", () => {
    // Fails the moment LEGAL_STATUS becomes "final" while a document or the
    // company details still say [in te vullen]. Fill them in first.
    if (LEGAL_STATUS === "final") {
      expect(placeholdersIn(documents)).toEqual([]);
      expect(filledCompany()).toEqual(COMPANY);
    } else {
      expect(LEGAL_STATUS).toBe("concept");
    }
  });

  it("finds open placeholders in every kind of block", () => {
    const doc: LegalDocument = {
      title: "Test",
      updatedIso: "2026-12-10",
      updatedLabel: "10 december 2026",
      intro: "Intro",
      sections: [
        {
          id: "a",
          heading: "A",
          blocks: [
            { kind: "p", text: `Termijn: ${TO_FILL}` },
            { kind: "list", items: ["klaar", `Adres: ${TO_FILL}`] },
            { kind: "table", head: ["x", "y"], rows: [["Waar", TO_FILL]] },
            { kind: "form", title: "Voor de klant", fields: ["Naam", "Handtekening"] },
          ],
        },
      ],
    };
    expect(placeholdersIn([doc])).toEqual([
      `Test › A: Termijn: ${TO_FILL}`,
      `Test › A: Adres: ${TO_FILL}`,
      `Test › A: ${TO_FILL}`,
    ]);
  });

  it("keeps the signature and customer blocks as empty templates", () => {
    const forms = dpaDocument.sections.flatMap((section) =>
      section.blocks.filter((block) => block.kind === "form"),
    );
    expect(forms.length).toBeGreaterThanOrEqual(3);
    for (const form of forms) {
      expect(JSON.stringify(form)).not.toContain(TO_FILL);
    }
    // Forms only belong in the agreement that gets signed.
    for (const doc of [privacyDocument, termsDocument]) {
      expect(doc.sections.flatMap((s) => s.blocks).some((b) => b.kind === "form")).toBe(
        false,
      );
    }
  });
});

describe("filledCompany", () => {
  const full = {
    name: "Voorbeeld bv",
    kbo: "BE 0123.456.789",
    legalForm: "BV, RPR Brussel",
    address: "Straat 1, 1000 Brussel",
    email: "privacy@voorbeeld.test",
  };

  it("returns the details once all of them are filled in", () => {
    expect(filledCompany(full)).toEqual(full);
  });

  it("returns null while any field is open or empty", () => {
    expect(filledCompany({ ...full, kbo: TO_FILL })).toBeNull();
    expect(filledCompany({ ...full, address: "  " })).toBeNull();
  });
});

describe("document content", () => {
  const all = (doc: LegalDocument) => JSON.stringify(doc);

  it("shows the agreement version at the top and dates every document", () => {
    expect(dpaDocument.version).toBe(DPA_VERSION);
    expect(DPA_VERSION).toMatch(/^\d{4}-\d{2}-v\d+$/);
    for (const doc of documents) {
      expect(doc.updatedIso).toBe("2026-12-29");
    }
  });

  it("states retention as the product does it (anonymise after leaving)", () => {
    const sentence =
      "Zolang iemand in dienst is. Na het vertrek minstens 5 jaar na de laatste registratie (of de langere termijn van de werkgever)";
    expect(all(privacyDocument)).toContain(sentence);
    expect(all(dpaDocument)).toContain(sentence);
    expect(all(privacyDocument)).toContain("ongeveer 24 uur");
    expect(all(privacyDocument)).not.toMatch(/maximaal 24 uur/i);
  });

  it("lists the data the product stores", () => {
    for (const doc of [privacyDocument, dpaDocument]) {
      const text = all(doc);
      for (const word of [
        "personeelsnummer",
        "statuut",
        "taal",
        "kiosk-tablet",
        "uitnodigingen",
        "exportbestanden",
      ]) {
        expect(text.toLowerCase()).toContain(word);
      }
    }
    const privacy = all(privacyDocument);
    // The cookie names as the code sets them (lib/auth/cookies.ts, site-cookie, Supabase).
    for (const name of ["sb-…", "cx_flow", "cx_org", "cx_act", "cx_site", "cx_kiosk"]) {
      expect(privacy).toContain(name);
    }
    expect(privacy).toContain("strikt nodig");
    expect(privacy).toContain("geen verbinding");
    expect(all(dpaDocument)).toContain("Aard van de verwerking");
  });

  it("describes the end of the service: 30 days to export, names removed, everything deleted after a year", () => {
    for (const doc of [termsDocument, dpaDocument]) {
      const text = all(doc);
      expect(text).toContain("30 dagen bekijken en exporteren");
      expect(text).toContain("verwijdert Cloxa de namen en contactgegevens");
      expect(text).toContain(
        "Een jaar na het einde van de dienst verwijdert Cloxa alles",
      );
      expect(text).toContain(
        "Back-ups bij de databaseleverancier verdwijnen volgens hun eigen bewaartermijn",
      );
      // No promise of anonymity or of handing the data back instead of deleting it.
      expect(text).not.toContain("anonimiseert");
      expect(text).not.toContain("zoals de klant kiest");
    }
    const privacy = all(privacyDocument);
    expect(privacy).toContain(
      "Een jaar na het einde van de dienst verwijderen we alles",
    );
    expect(privacy).toContain("al 30 dagen na het einde van de dienst");
  });

  it("uses Turnstile only on the pilot form, outside the processor agreement", () => {
    expect(all(privacyDocument)).toContain(
      "Alleen op dat formulier, niet bij het inloggen",
    );
    expect(all(dpaDocument)).not.toContain("Turnstile");
  });

  it("never claims compliance", () => {
    for (const doc of documents) {
      expect(all(doc)).not.toMatch(
        /compliant|wettelijk in orde|inspectieproof|payroll-ready|onveranderbaar/i,
      );
    }
  });
});
