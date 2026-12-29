import { describe, expect, it } from "vitest";

import { MAX_REMOVED, removalsOf, removedKind } from "./removal";

/** "in bs be out" as registrations; the ids are the words with their place. */
function day(words: string, last = false) {
  const TYPES: Record<string, string> = {
    in: "clock_in",
    out: "clock_out",
    bs: "break_start",
    be: "break_end",
  };
  const list = words.split(" ");
  return list.map((word, index) => ({
    id: `${word}${index}`,
    type: TYPES[word]!,
    ...(last && index === list.length - 1 ? { last: true as const } : {}),
  }));
}

const ids = (words: string, last = false) =>
  removalsOf(day(words, last)).choices.map(({ kind, events }) => [
    kind,
    ...events.map(({ id }) => id),
  ]);

describe("removalsOf", () => {
  it("offers a pause with its start and end, and the whole shift", () => {
    expect(ids("in bs be out")).toEqual([
      ["break", "bs1", "be2"],
      ["shift", "in0", "bs1", "be2", "out3"],
    ]);
  });

  it("keeps two shifts on one day apart", () => {
    expect(ids("in out in bs be out")).toEqual([
      ["shift", "in0", "out1"],
      ["break", "bs3", "be4"],
      ["shift", "in2", "bs3", "be4", "out5"],
    ]);
  });

  it("offers one press only when nothing comes after it", () => {
    expect(ids("in out", true)).toEqual([
      ["moment", "out1"],
      ["shift", "in0", "out1"],
    ]);
    expect(ids("in bs be", true)).toEqual([
      ["break", "bs1", "be2"],
      ["moment", "be2"],
      ["shift", "in0", "bs1", "be2"],
    ]);
  });

  it("offers a running pause and a shift just started once", () => {
    expect(ids("in bs", true)).toEqual([
      ["break", "bs1"],
      ["shift", "in0", "bs1"],
    ]);
    expect(ids("in", true)).toEqual([["shift", "in0"]]);
  });

  it("lets a registration outside any shift go on its own", () => {
    expect(ids("out in out")).toEqual([
      ["moment", "out0"],
      ["shift", "in1", "out2"],
    ]);
  });

  it("never offers more than one request can take", () => {
    const four = removalsOf(day("in bs be bs be bs be bs be out"));
    expect(four.choices.at(-1)?.events).toHaveLength(MAX_REMOVED);
    expect(four.tooLong).toEqual([]);

    const five = removalsOf(day("in bs be bs be bs be bs be bs be out"));
    expect(five.choices.map(({ kind }) => kind)).toEqual(Array(5).fill("break"));
    expect(five.tooLong).toHaveLength(1);
    expect(five.tooLong[0]!.events).toHaveLength(12);
  });
});

describe("removedKind", () => {
  const kind = (words: string) => removedKind(day(words).map(({ type }) => type));

  it("names a pause, a shift (also one that still ran) and a single press", () => {
    expect(kind("bs be")).toBe("break");
    expect(kind("in bs be out")).toBe("shift");
    expect(kind("in bs be")).toBe("shift");
    expect(kind("out")).toBe("moment");
  });

  it("does not call anything else one thing", () => {
    expect(kind("in out in out")).toBeNull();
    expect(kind("out in")).toBeNull();
    expect(kind("be out")).toBeNull();
    expect(removedKind([])).toBeNull();
  });
});
