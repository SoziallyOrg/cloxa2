import { describe, expect, it } from "vitest";

import {
  addSeenIds,
  hasUnseenAnswer,
  parseSeenIds,
  seenKey,
  seenOnScreen,
} from "./seen";

describe("hasUnseenAnswer", () => {
  it("is false without any decision", () => {
    expect(hasUnseenAnswer(null, null)).toBe(false);
    expect(hasUnseenAnswer(null, "2026-12-01T10:00:00Z")).toBe(false);
  });

  it("is true for a decision on a device that has seen nothing", () => {
    expect(hasUnseenAnswer("2026-12-01T10:00:00Z", null)).toBe(true);
  });

  it("is true only for a decision later than the seen one", () => {
    const seen = "2026-12-01T10:00:00Z";
    expect(hasUnseenAnswer("2026-12-01T10:00:01Z", seen)).toBe(true);
    expect(hasUnseenAnswer("2026-12-01T10:00:00Z", seen)).toBe(false);
    expect(hasUnseenAnswer("2026-11-30T10:00:00Z", seen)).toBe(false);
  });

  it("compares instants, not strings", () => {
    expect(hasUnseenAnswer("2026-12-01T11:00:00+01:00", "2026-12-01T10:00:00Z")).toBe(
      false,
    );
  });

  it("treats an unreadable seen value as unseen and a bad decision as nothing", () => {
    expect(hasUnseenAnswer("2026-12-01T10:00:00Z", "kapot")).toBe(true);
    expect(hasUnseenAnswer("kapot", null)).toBe(false);
  });
});

describe("seenOnScreen", () => {
  it("counts what is inside the window while the page is visible", () => {
    expect(seenOnScreen(new Set(["a", "b"]), "visible")).toEqual(["a", "b"]);
  });

  it("counts nothing while the page is hidden", () => {
    expect(seenOnScreen(new Set(["a", "b"]), "hidden")).toEqual([]);
  });
});

describe("addSeenIds", () => {
  it("adds only what is new", () => {
    expect(addSeenIds(null, ["a"])).toBe("a");
    expect(addSeenIds("a", ["a", "b"])).toBe("a,b");
    expect(addSeenIds("a,b", ["b"])).toBeNull();
    expect(addSeenIds("a", [])).toBeNull();
  });

  it("keeps the newest hundred", () => {
    const many = Array.from({ length: 100 }, (_, index) => `id${index}`);
    const ids = parseSeenIds(addSeenIds(many.join(","), ["new"]));
    expect(ids).toHaveLength(100);
    expect(ids[0]).toBe("id1");
    expect(ids.at(-1)).toBe("new");
  });

  it("reads nothing from nothing", () => {
    expect(parseSeenIds(null)).toEqual([]);
    expect(parseSeenIds("")).toEqual([]);
  });
});

describe("seenKey", () => {
  it("is per employee", () => {
    expect(seenKey("abc")).toBe("cloxa.vragenSeen.abc");
  });
});
