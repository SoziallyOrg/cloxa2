import { describe, expect, it } from "vitest";

import {
  groupSecret,
  otpauthUri,
  parseEmailCode,
  parseSixDigitCode,
} from "./form-state";

describe("parseSixDigitCode", () => {
  it("accepts six digits, with spaces people paste", () => {
    expect(parseSixDigitCode("123456")).toBe("123456");
    expect(parseSixDigitCode(" 123 456 ")).toBe("123456");
  });

  it("refuses anything else", () => {
    expect(parseSixDigitCode("12345")).toBeNull();
    expect(parseSixDigitCode("1234567")).toBeNull();
    expect(parseSixDigitCode("12a456")).toBeNull();
    expect(parseSixDigitCode(null)).toBeNull();
  });
});

describe("parseEmailCode", () => {
  it("accepts whatever length Supabase is set to: 6 to 8 digits", () => {
    expect(parseEmailCode("123456")).toBe("123456");
    expect(parseEmailCode("1234567")).toBe("1234567");
    expect(parseEmailCode("1234 5678")).toBe("12345678");
  });

  it("refuses anything else", () => {
    expect(parseEmailCode("12345")).toBeNull();
    expect(parseEmailCode("123456789")).toBeNull();
    expect(parseEmailCode("1234567a")).toBeNull();
    expect(parseEmailCode(null)).toBeNull();
  });
});

describe("groupSecret", () => {
  it("groups by four for manual entry", () => {
    expect(groupSecret("ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
    expect(groupSecret("")).toBe("");
  });
});

describe("otpauthUri", () => {
  it("keeps the TOTP link Supabase returns", () => {
    const uri =
      "otpauth://totp/Cloxa:jan%40voorbeeld.be?issuer=Cloxa&secret=ABCDEFGHIJKLMNOP";
    expect(otpauthUri(uri)).toBe(uri);
  });

  it("drops anything that is not a plain otpauth TOTP link", () => {
    expect(otpauthUri("javascript:alert(1)")).toBeNull();
    expect(otpauthUri("https://example.com/otpauth://totp/x")).toBeNull();
    expect(otpauthUri("otpauth://hotp/Cloxa?secret=A")).toBeNull();
    expect(otpauthUri("otpauth://totp/Cloxa?secret=A B")).toBeNull();
    expect(otpauthUri('otpauth://totp/Cloxa"onclick=x')).toBeNull();
    expect(otpauthUri(`otpauth://totp/${"a".repeat(2048)}`)).toBeNull();
    expect(otpauthUri(undefined)).toBeNull();
    expect(otpauthUri("")).toBeNull();
  });
});
