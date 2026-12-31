import { describe, expect, it } from "vitest";

import {
  finishTyping,
  formatTyping,
  parseTime,
  stepTime,
  withPart,
} from "./time-input";

/** The text after typing these keys one by one. */
const typed = (keys: string) =>
  [...keys].reduce((text, key) => formatTyping(text + key), "");

describe("typing a time", () => {
  it("puts the colon in by itself", () => {
    expect(typed("0830")).toBe("08:30");
    expect(typed("830")).toBe("8:30");
    expect(typed("1705")).toBe("17:05");
    expect(typed("2359")).toBe("23:59");
    expect(typed("8:30")).toBe("8:30");
    expect(typed("8u30")).toBe("8:30");
    expect(typed("8.30")).toBe("8:30");
  });

  it("never makes another time of what is none", () => {
    expect(typed("2400")).toBe("24:00");
    expect(typed("2530")).toBe("25:30");
    expect(parseTime(typed("2530"))).toBeNull();
    expect(finishTyping("25:30")).toBe("25:30");
    expect(finishTyping("24:00")).toBe("00:00");
    expect(finishTyping("24")).toBe("00:00");
  });

  it("takes a pasted time, and stops at five signs", () => {
    expect(formatTyping("17:05")).toBe("17:05");
    expect(typed("08301")).toBe("08:30");
  });

  it("can be erased", () => {
    expect(formatTyping("08:")).toBe("08:");
    expect(formatTyping("08")).toBe("08");
    expect(formatTyping("")).toBe("");
  });

  it("is a time only when it is one", () => {
    expect(parseTime("8:30")).toBe("08:30");
    expect(parseTime("24:00")).toBeNull();
    expect(parseTime("12:60")).toBeNull();
    expect(parseTime("12:3")).toBeNull();
    expect(parseTime("")).toBeNull();
  });

  it("reads a lonely hour as the whole hour when the field is left", () => {
    expect(finishTyping("8")).toBe("08:00");
    expect(finishTyping("08:")).toBe("08:00");
    expect(finishTyping("8:30")).toBe("08:30");
    expect(finishTyping("")).toBe("");
    expect(finishTyping("99")).toBe("99");
  });
});

describe("choosing a time", () => {
  it("keeps the other half", () => {
    expect(withPart("08:30", { hours: 17 })).toBe("17:30");
    expect(withPart("08:30", { minutes: 5 })).toBe("08:05");
    expect(withPart("", { hours: 9 })).toBe("09:00");
  });

  it("steps per five minutes, past midnight too", () => {
    expect(stepTime("08:30", 1)).toBe("08:35");
    expect(stepTime("08:32", 1)).toBe("08:35");
    expect(stepTime("08:32", -1)).toBe("08:30");
    expect(stepTime("23:55", 1)).toBe("00:00");
    expect(stepTime("00:00", -1)).toBe("23:55");
  });
});
