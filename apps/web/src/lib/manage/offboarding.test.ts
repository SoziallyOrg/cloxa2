import { describe, expect, it } from "vitest";

import { RpcError } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import {
  effectiveRetentionYears,
  mapOffboardError,
  offboardConfirmLines,
} from "./offboarding";

function render(lines: ReturnType<typeof offboardConfirmLines>): string[] {
  return lines.map((line) => t(line.key, line.values));
}

describe("offboardConfirmLines", () => {
  it("tells a person with a login that they lose access here only, and what stays", () => {
    const text = render(
      offboardConfirmLines({
        name: "Jan",
        organizationName: "Bakkerij Peeters",
        pendingRequests: 0,
        hasLogin: true,
        hasOpenInvitation: false,
        hasPin: true,
        retentionYears: 7,
      }),
    );
    expect(text).toEqual([
      "Jan kan niet meer inloggen bij Bakkerij Peeters.",
      "Jan kan nog wel een bestand met de eigen gegevens downloaden.",
      "Jan kan niet meer klokken, ook niet op de kiosk.",
      "De kiosk-pincode van Jan wordt gewist.",
      "Alle geregistreerde uren blijven bewaard.",
      "Na 7 jaar haalt Cloxa de naam automatisch weg: de uren blijven zonder naam bewaard.",
      'Vergist? Met de knop "Terug in dienst" draai je dit terug.',
    ]);
  });

  it("skips the login and export lines for a kiosk-only worker", () => {
    const keys = offboardConfirmLines({
      name: "Els",
      organizationName: "Bakkerij Peeters",
      pendingRequests: 0,
      hasLogin: false,
      hasOpenInvitation: false,
      hasPin: false,
      retentionYears: 5,
    }).map((line) => line.key);
    expect(keys).not.toContain("manageEmployee.offboardConsequenceLogin");
    expect(keys).not.toContain("manageEmployee.offboardConsequenceExport");
    expect(keys).not.toContain("manageEmployee.offboardConsequencePin");
    expect(keys[0]).toBe("manageEmployee.offboardConsequenceClock");
  });

  it("says that an invitation nobody accepted is withdrawn", () => {
    const text = render(
      offboardConfirmLines({
        name: "Els",
        organizationName: "Bakkerij Peeters",
        pendingRequests: 0,
        hasLogin: false,
        hasOpenInvitation: true,
        hasPin: false,
        retentionYears: 5,
      }),
    );
    expect(text[0]).toBe("De open uitnodiging wordt ingetrokken.");
  });

  it("asks to decide open requests first, in the singular and the plural", () => {
    const first = (pendingRequests: number) =>
      render(
        offboardConfirmLines({
          name: "Els",
          organizationName: "Bakkerij Peeters",
          pendingRequests,
          hasLogin: false,
          hasOpenInvitation: false,
          hasPin: false,
          retentionYears: 5,
        }),
      )[0];
    expect(first(1)).toBe(
      "Beslis eerst over 1 openstaande vraag: tot 30 dagen na de laatste werkdag kan dat nog, daarna niet meer.",
    );
    expect(first(2)).toBe(
      "Beslis eerst over 2 openstaande vragen: tot 30 dagen na de laatste werkdag kan dat nog, daarna niet meer.",
    );
    expect(first(0)).toBe("Els kan niet meer klokken, ook niet op de kiosk.");
  });

  it("never promises less than the 5-year minimum", () => {
    const retention = offboardConfirmLines({
      name: "Els",
      organizationName: "Bakkerij Peeters",
      pendingRequests: 0,
      hasLogin: false,
      hasOpenInvitation: false,
      hasPin: false,
      retentionYears: 2,
    }).find((line) => line.key === "manageEmployee.offboardConsequenceRetention");
    expect(retention?.values).toEqual({ years: 5 });
  });
});

describe("effectiveRetentionYears", () => {
  it("reads the setting and applies the floor", () => {
    expect(effectiveRetentionYears({ retention_years: 8 })).toBe(8);
    expect(effectiveRetentionYears({ retention_years: 3 })).toBe(5);
    expect(effectiveRetentionYears({})).toBe(5);
    expect(effectiveRetentionYears(null)).toBe(5);
    expect(effectiveRetentionYears({ retention_years: "9" })).toBe(5);
  });
});

describe("mapOffboardError", () => {
  const rpc = (message: string) =>
    new RpcError("rpc_offboard_employee", { message, code: "42501" });

  it("maps the database refusals to plain copy", () => {
    expect(mapOffboardError(rpc("cannot_offboard_owner"))).toBe(
      "manageEmployee.errorOwner",
    );
    expect(mapOffboardError(rpc("cannot_offboard_self"))).toBe(
      "manageEmployee.errorSelf",
    );
    expect(mapOffboardError(rpc("employee_anonymised"))).toBe(
      "manageEmployee.errorAnonymised",
    );
    expect(mapOffboardError(rpc("not_authorized"))).toBe(
      "manageEmployee.errorNotAllowed",
    );
    expect(mapOffboardError(rpc("membership_suspended"))).toBe(
      "manageEmployee.errorMembershipSuspended",
    );
    expect(mapOffboardError(rpc("left_at_before_last_event"))).toBe(
      "manageEmployee.errorLeftAtBeforeLastEvent",
    );
    expect(mapOffboardError(rpc("invalid_left_at"))).toBe(
      "manageEmployee.errorLeftAtInvalid",
    );
    expect(mapOffboardError(rpc("open_shift"))).toBe("manageEmployee.errorOpenShift");
    expect(mapOffboardError(new Error("boom"))).toBe("manageEmployee.errorGeneric");
  });
});
