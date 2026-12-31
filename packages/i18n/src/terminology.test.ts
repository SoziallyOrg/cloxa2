import { describe, expect, it } from "vitest";

import { catalog } from "./catalog";

/** Every message in the catalog as [dotted key, text]. */
function messages(node: unknown, prefix = ""): [string, string][] {
  if (typeof node === "string") return [[prefix, node]];
  if (node === null || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) =>
    messages(value, prefix ? `${prefix}.${key}` : key),
  );
}

// The frozen v2 export headers and labels keep their words (see docs/design.md, Glossary).
const FROZEN = /^exports\.(csv|correctionsCsv)\./;

// One word per concept (docs/design.md, Glossary). Each entry is a word the UI no longer uses.
const BANNED: [RegExp, string][] = [
  [/\bshifts?\b/i, "dienst"],
  [/\b(admin|manager)s?\b/i, "beheerder / leidinggevende"],
  [/\bverantwoordelijke\b/i, "leidinggevende"],
  [/\bafgewezen\b/i, "geweigerd"],
  [/\bannuleren\b/i, "Annuleer"],
  [/\bnetto\b/i, "gewerkt"],
  [
    /\b(correctie)?aanvra(ag|gen)\b/i,
    "vraag (the pilot application in pilot.* is the exception)",
  ],
  // The chain check proves no break was found, not that nothing ever changed.
  [/\b(onveranderd|aangetast)\b/i, "geen breuk in de keten"],
];

const PILOT_APPLICATION = /^(landing|pilot)\./;

describe("catalog terminology", () => {
  const all = messages(catalog).filter(([key]) => !FROZEN.test(key));

  it.each(BANNED)("does not use %s in the UI (use %s)", (pattern) => {
    const hits = all
      .filter(([key, text]) => {
        if (!pattern.test(text)) return false;
        // The marketing 'aanvraag' is the pilot application, a different concept.
        return !(pattern.source.includes("aanvra") && PILOT_APPLICATION.test(key));
      })
      .map(([key]) => key);
    expect(hits).toEqual([]);
  });

  it("names the roles as the exports do", () => {
    expect(catalog.manageTeam.roleAdmin).toBe(catalog.exports.correctionsCsv.roleAdmin);
    expect(catalog.manageTeam.roleManager).toBe(
      catalog.exports.correctionsCsv.roleManager,
    );
  });
});
