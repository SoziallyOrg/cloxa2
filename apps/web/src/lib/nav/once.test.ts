import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { markDoneHere, wasDoneHere } from "./once";

let marks: Map<string, string>;

function openAt(key: string | null, search: string): void {
  vi.stubGlobal("window", {
    location: { search },
    sessionStorage: {
      getItem: (name: string) => marks.get(name) ?? null,
      setItem: (name: string, value: string) => void marks.set(name, value),
    },
    ...(key === null ? {} : { navigation: { currentEntry: { key } } }),
  });
}

beforeEach(() => {
  marks = new Map();
});
afterEach(() => vi.unstubAllGlobals());

describe("once per place in the history", () => {
  it("is done on this entry only", () => {
    openAt("a", "?gecorrigeerd=1");
    expect(wasDoneHere("gecorrigeerd", "1")).toBe(false);
    markDoneHere("gecorrigeerd");
    expect(wasDoneHere("gecorrigeerd", "1")).toBe(true);
    // The same address again after another correction: a new entry.
    openAt("b", "?gecorrigeerd=1");
    expect(wasDoneHere("gecorrigeerd", "1")).toBe(false);
  });

  it("does another value on the same entry again", () => {
    openAt("a", "?verstuurd=1");
    markDoneHere("verstuurd");
    expect(wasDoneHere("verstuurd", "2")).toBe(false);
  });

  it("marks nothing that the address does not ask", () => {
    openAt("a", "?toon=actief");
    markDoneHere("uitnodigen");
    expect(marks.size).toBe(0);
  });

  it("does it again in a browser that does not tell the entry", () => {
    openAt(null, "?vraag=1");
    markDoneHere("vraag");
    expect(wasDoneHere("vraag", "1")).toBe(false);
  });

  it("keeps the last fifty", () => {
    for (let at = 0; at < 60; at += 1) {
      openAt(`k${at}`, "?vraag=1");
      markDoneHere("vraag");
    }
    expect(wasDoneHere("vraag", "1")).toBe(true);
    openAt("k0", "?vraag=1");
    expect(wasDoneHere("vraag", "1")).toBe(false);
    expect(marks.get("cloxa.once")?.split(" ")).toHaveLength(50);
  });
});
