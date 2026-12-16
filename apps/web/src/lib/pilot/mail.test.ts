import { describe, expect, it } from "vitest";

import { formatPilotMail, singleLine } from "./mail";

const ID = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a01";

const REQUEST = {
  company: "Bakkerij Zon",
  employees: "10-49",
  sector: "horeca",
} as const;

describe("formatPilotMail", () => {
  it("names the company, size, sector and request id, and nothing else", () => {
    const mail = formatPilotMail(REQUEST, ID);
    expect(mail.subject).toBe("Nieuwe pilotaanvraag: Bakkerij Zon");
    expect(mail.text).toContain("Bedrijf: Bakkerij Zon");
    expect(mail.text).toContain("Medewerkers: 10 tot 49");
    expect(mail.text).toContain("Sector: horeca");
    expect(mail.text).toContain(`Aanvraag-id: ${ID}`);
    expect(mail.text).toContain("pnpm ops requests");
  });

  it("holds no contact details even when the whole parsed request is passed", () => {
    const full = {
      ...REQUEST,
      vat: "BE0403019261",
      name: "Jo Peeters",
      email: "jo@example.test",
      phone: "0470 12 34 56",
      message: "Bel mij na 17u",
    };
    const mail = formatPilotMail(full, ID);
    for (const secret of [full.vat, full.name, full.email, full.phone, full.message]) {
      expect(mail.text).not.toContain(secret);
      expect(mail.subject).not.toContain(secret);
    }
  });

  it("never lets a line break in the company name reach the subject or add a line", () => {
    const mail = formatPilotMail(
      { ...REQUEST, company: "Zon\r\nBcc: iemand@example.test" },
      ID,
    );
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject).toBe("Nieuwe pilotaanvraag: Zon Bcc: iemand@example.test");
    expect(mail.text).toContain("Bedrijf: Zon Bcc: iemand@example.test\n");
  });
});

describe("singleLine", () => {
  it("replaces control characters and caps the length", () => {
    expect(singleLine("a\tb\u0000c d")).toBe("a b c d");
    expect(singleLine("x".repeat(200))).toHaveLength(80);
  });
});
