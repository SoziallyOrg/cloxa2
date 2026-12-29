import { describe, expect, it } from "vitest";

import {
  closeOrgNameRefusal,
  confirmRefusal,
  hostConfirmationMatches,
  isLoopbackHost,
  needsHostConfirmation,
  ownerMailReport,
  parseOpsArgs,
  resendOwnerRefusal,
  targetHost,
} from "./ops-lib.ts";

const ID = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a01";

describe("parseOpsArgs", () => {
  it("reads requests", () => {
    expect(parseOpsArgs(["requests"])).toEqual({
      ok: true,
      command: { kind: "requests", envFile: null },
    });
  });

  it("reads activate with a site, in both flag styles, and --confirm anywhere", () => {
    const expected = {
      ok: true,
      command: {
        kind: "activate",
        id: ID,
        site: "Bakkerij Zon",
        name: null,
        confirm: true,
        envFile: null,
      },
    };
    expect(
      parseOpsArgs(["activate", ID, "--site", "Bakkerij Zon", "--confirm"]),
    ).toEqual(expected);
    expect(parseOpsArgs(["--confirm", "activate", ID, "--site=Bakkerij Zon"])).toEqual(
      expected,
    );
  });

  it("defaults to no site and no confirmation", () => {
    expect(parseOpsArgs(["activate", ID.toUpperCase()])).toEqual({
      ok: true,
      command: {
        kind: "activate",
        id: ID,
        site: null,
        name: null,
        confirm: false,
        envFile: null,
      },
    });
  });

  it("reads activate with a corrected organization name, in both flag styles", () => {
    const expected = {
      ok: true,
      command: {
        kind: "activate",
        id: ID,
        site: null,
        name: "Bakkerij Zon BV",
        confirm: true,
        envFile: null,
      },
    };
    expect(
      parseOpsArgs(["activate", ID, "--name", " Bakkerij Zon BV ", "--confirm"]),
    ).toEqual(expected);
    expect(
      parseOpsArgs(["activate", ID, "--name=Bakkerij Zon BV", "--confirm"]),
    ).toEqual(expected);
    expect(
      parseOpsArgs(["activate", ID, "--name", "Zon BV", "--site", "Winkel"]),
    ).toMatchObject({ ok: true, command: { name: "Zon BV", site: "Winkel" } });
  });

  it("reads forget-request, with and without --confirm", () => {
    expect(parseOpsArgs(["forget-request", ID.toUpperCase()])).toEqual({
      ok: true,
      command: { kind: "forget-request", id: ID, confirm: false, envFile: null },
    });
    expect(
      parseOpsArgs(["forget-request", ID, "--confirm", "--env-file", "prod.env"]),
    ).toEqual({
      ok: true,
      command: { kind: "forget-request", id: ID, confirm: true, envFile: "prod.env" },
    });
  });

  it("reads resend-owner, which needs an organization id and --confirm", () => {
    const parsed = parseOpsArgs(["resend-owner", ID.toUpperCase()]);
    expect(parsed).toEqual({
      ok: true,
      command: { kind: "resend-owner", id: ID, confirm: false, envFile: null },
    });
    expect(parsed.ok && confirmRefusal(parsed.command)).toContain("--confirm");
    expect(parseOpsArgs(["resend-owner", "eigenaar@example.test"]).ok).toBe(false);
    expect(parseOpsArgs(["resend-owner", ID, "--name", "Zon"]).ok).toBe(false);
  });

  it("reads reject and --env-file", () => {
    expect(
      parseOpsArgs(["reject", ID, "--confirm", "--env-file", "../prod.env"]),
    ).toEqual({
      ok: true,
      command: { kind: "reject", id: ID, confirm: true, envFile: "../prod.env" },
    });
  });

  it("reads reset-mfa with a lowercased e-mail", () => {
    expect(
      parseOpsArgs([
        "reset-mfa",
        " Iemand@Example.TEST",
        "--confirm",
        "--env-file",
        "x.env",
      ]),
    ).toEqual({
      ok: true,
      command: {
        kind: "reset-mfa",
        email: "iemand@example.test",
        confirm: true,
        envFile: "x.env",
      },
    });
    expect(parseOpsArgs(["reset-mfa", "iemand@example.test"])).toMatchObject({
      ok: true,
      command: { kind: "reset-mfa", confirm: false },
    });
  });

  it("refuses reset-mfa without a valid e-mail or with a site", () => {
    for (const args of [
      ["reset-mfa"],
      ["reset-mfa", "geen-mail"],
      ["reset-mfa", ID],
      ["reset-mfa", "a@b.test", "--site", "X"],
    ]) {
      expect(parseOpsArgs(args).ok, args.join(" ")).toBe(false);
    }
  });

  it("reads close-org with the exact name, in both flag styles, and an optional label", () => {
    const expected = {
      ok: true,
      command: {
        kind: "close-org",
        id: ID,
        name: "Bakkerij Zon BV",
        by: null,
        confirm: true,
        envFile: null,
      },
    };
    expect(
      parseOpsArgs([
        "close-org",
        ID.toUpperCase(),
        "--name",
        "Bakkerij Zon BV",
        "--confirm",
      ]),
    ).toEqual(expected);
    expect(
      parseOpsArgs(["--confirm", "close-org", ID, "--name=Bakkerij Zon BV"]),
    ).toEqual(expected);
    expect(parseOpsArgs(["close-org", ID, "--by", "Samim"])).toEqual({
      ok: true,
      command: {
        kind: "close-org",
        id: ID,
        name: null,
        by: "Samim",
        confirm: false,
        envFile: null,
      },
    });
  });

  it("refuses close-org without an organization id, and options of other commands", () => {
    for (const args of [
      ["close-org"],
      ["close-org", "Bakkerij Zon BV"],
      ["close-org", ID, "--site", "X"],
      ["close-org", ID, "--name", "x".repeat(201)],
      ["close-org", ID, "--by", "x".repeat(101)],
      ["activate", ID, "--by", "Samim"],
      ["reset-mfa", "a@b.test", "--by", "Samim"],
    ]) {
      expect(parseOpsArgs(args).ok, args.join(" ")).toBe(false);
    }
  });

  it.each([
    [[], "Geen commando"],
    [["frobnicate"], "Onbekend commando"],
    [["activate"], "geldig aanvraag-id"],
    [["activate", "niet-een-uuid"], "geldig aanvraag-id"],
    [["reject", ID, "--site", "X"], "reject kent alleen --confirm"],
    [["reject", ID, "--name", "X"], "reject kent alleen --confirm"],
    [["forget-request"], "geldig aanvraag-id"],
    [["forget-request", "jo@example.test"], "geldig aanvraag-id"],
    [["forget-request", ID, "--site", "X"], "forget-request kent alleen --confirm"],
    [["forget-request", ID, "--name", "X"], "forget-request kent alleen --confirm"],
    [["requests", "--name", "X"], "alleen --env-file"],
    [["reset-mfa", "a@b.test", "--name", "X"], "alleen --confirm"],
    [["activate", ID, "--name"], "--name heeft een waarde nodig"],
    [["activate", ID, "--name", "--confirm"], "--name heeft een waarde nodig"],
    [["activate", ID, "--name", "x".repeat(201)], "--name mag hoogstens 200"],
    [["activate", ID, "--site", "x".repeat(201)], "--site mag hoogstens 200"],
    [["requests", ID], "geen argumenten"],
    [["requests", "--confirm"], "alleen --env-file"],
    [["activate", ID, "--site"], "--site heeft een waarde nodig"],
    [["activate", ID, "--site", "--confirm"], "--site heeft een waarde nodig"],
    [["activate", ID, "--confirm=ja"], "--confirm heeft geen waarde"],
    [["activate", ID, "--yolo"], "Onbekende optie"],
    [["activate", ID, "extra"], "Te veel argumenten"],
  ])("refuses %j", (argv, message) => {
    const result = parseOpsArgs(argv);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(message);
  });
});

describe("confirmation guards", () => {
  it("refuses changes without --confirm, but lets a listing through", () => {
    expect(confirmRefusal({ kind: "requests", envFile: null })).toBeNull();
    expect(
      confirmRefusal({ kind: "reject", id: ID, confirm: false, envFile: null }),
    ).toContain("--confirm");
    expect(
      confirmRefusal({
        kind: "activate",
        id: ID,
        site: null,
        name: null,
        confirm: false,
        envFile: null,
      }),
    ).toContain("--confirm");
    expect(
      confirmRefusal({ kind: "reject", id: ID, confirm: true, envFile: null }),
    ).toBeNull();
    expect(
      confirmRefusal({ kind: "forget-request", id: ID, confirm: false, envFile: null }),
    ).toContain("--confirm");
    expect(
      confirmRefusal({ kind: "forget-request", id: ID, confirm: true, envFile: null }),
    ).toBeNull();
    expect(
      confirmRefusal({
        kind: "reset-mfa",
        email: "a@b.test",
        confirm: false,
        envFile: null,
      }),
    ).toContain("--confirm");
  });

  it("reads org-status (read-only) and refuses a bad id or changing options", () => {
    expect(
      parseOpsArgs(["org-status", ID.toUpperCase(), "--env-file", ".env.ops"]),
    ).toEqual({
      ok: true,
      command: { kind: "org-status", id: ID, envFile: ".env.ops" },
    });
    for (const argv of [
      ["org-status"],
      ["org-status", "Bakkerij Zon BV"],
      ["org-status", ID, "--confirm"],
      ["org-status", ID, "--name", "x"],
    ]) {
      expect(parseOpsArgs(argv).ok, argv.join(" ")).toBe(false);
    }
    expect(confirmRefusal({ kind: "org-status", id: ID, envFile: null })).toBeNull();
  });

  it("refuses close-org without --confirm", () => {
    const base = {
      kind: "close-org",
      id: ID,
      name: "Bakkerij Zon BV",
      by: null,
      envFile: null,
    } as const;
    expect(confirmRefusal({ ...base, confirm: false })).toContain("--confirm");
    expect(confirmRefusal({ ...base, confirm: true })).toBeNull();
  });

  it("wants the organization name typed back exactly", () => {
    expect(closeOrgNameRefusal(null, "Bakkerij Zon BV")).toContain("--name");
    expect(closeOrgNameRefusal("Bakkerij Zon BV", "Bakkerij Zon BV")).toBeNull();
    expect(closeOrgNameRefusal(" Bakkerij Zon BV ", "Bakkerij Zon BV")).toBeNull();
    // Case and punctuation count: a near miss is not the same organization.
    expect(closeOrgNameRefusal("bakkerij zon bv", "Bakkerij Zon BV")).toContain(
      "komt niet overeen",
    );
    expect(closeOrgNameRefusal("Bakkerij Zon", "Bakkerij Zon BV")).toContain(
      "komt niet overeen",
    );
  });

  it("treats only loopback as local", () => {
    for (const host of ["localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]"]) {
      expect(isLoopbackHost(host)).toBe(true);
    }
    for (const host of [
      "abc.supabase.co",
      "127.0.0.1.evil.test",
      "10.0.0.5",
      "0.0.0.0",
    ]) {
      expect(isLoopbackHost(host)).toBe(false);
    }
    expect(needsHostConfirmation("http://127.0.0.1:54321")).toBe(false);
    expect(needsHostConfirmation("http://localhost:54321")).toBe(false);
    expect(needsHostConfirmation("https://abc.supabase.co")).toBe(true);
    expect(needsHostConfirmation("http://127.0.0.1.evil.test")).toBe(true);
    // An unreadable URL is never trusted as local.
    expect(needsHostConfirmation("niet een url")).toBe(true);
  });

  it("wants the exact host typed back", () => {
    const url = "https://abcd1234.supabase.co";
    expect(targetHost(url)).toBe("abcd1234.supabase.co");
    expect(hostConfirmationMatches("abcd1234.supabase.co", url)).toBe(true);
    expect(hostConfirmationMatches("  ABCD1234.supabase.co \n", url)).toBe(true);
    expect(hostConfirmationMatches("ja", url)).toBe(false);
    expect(hostConfirmationMatches("", url)).toBe(false);
    expect(hostConfirmationMatches("abcd1234.supabase.com", url)).toBe(false);
    expect(hostConfirmationMatches("anything", "niet een url")).toBe(false);
  });
});

describe("resendOwnerRefusal", () => {
  const owner = { closed_at: null, last_sign_in_at: null };

  it("allows only an owner who never logged in, of an open organization", () => {
    expect(resendOwnerRefusal(owner)).toBeNull();
    expect(resendOwnerRefusal(undefined)).toContain("Geen organisatie");
    expect(
      resendOwnerRefusal({ ...owner, last_sign_in_at: "2026-12-01T08:00:00Z" }),
    ).toContain("al eens ingelogd");
    expect(
      resendOwnerRefusal({ ...owner, closed_at: "2026-12-01T08:00:00Z" }),
    ).toContain("gesloten");
  });
});

describe("ownerMailReport", () => {
  it("never says a mail went out when it did not", () => {
    expect(ownerMailReport(null, ID)).toContain("verstuurd");
    const failed = ownerMailReport("over_email_send_rate_limit", ID);
    expect(failed).toContain("NIET verstuurd (over_email_send_rate_limit)");
    expect(failed).toContain(`resend-owner ${ID} --confirm`);
  });
});
