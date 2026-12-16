import { describe, expect, it } from "vitest";

import { applyPadKey, PIN_MAX_LENGTH } from "./pin-pad";

describe("applyPadKey", () => {
  it("appends digits up to the maximum length", () => {
    let pin = "";
    for (const key of "12345678") pin = applyPadKey(pin, key);
    expect(pin).toBe("123456");
    expect(pin).toHaveLength(PIN_MAX_LENGTH);
  });

  it("Backspace removes one digit and is safe on an empty pin", () => {
    expect(applyPadKey("1234", "Backspace")).toBe("123");
    expect(applyPadKey("", "Backspace")).toBe("");
  });

  it("ignores everything else", () => {
    expect(applyPadKey("12", "a")).toBe("12");
    expect(applyPadKey("12", "Enter")).toBe("12");
    expect(applyPadKey("12", "12")).toBe("12");
  });

  it("does not reject any PIN pattern (the database decides)", () => {
    let pin = "";
    for (const key of "1234") pin = applyPadKey(pin, key);
    expect(pin).toBe("1234");
  });
});
