import { describe, expect, it } from "vitest";

import { idGroups, IDS_PER_REQUEST, mapWithLimit } from "./groups";

describe("idGroups", () => {
  it("keeps every id, in order, in groups that fit in one address", () => {
    const ids = Array.from({ length: 2 * IDS_PER_REQUEST + 1 }, (_, at) => at);
    const groups = idGroups(ids);
    expect(groups.map((group) => group.length)).toEqual([
      IDS_PER_REQUEST,
      IDS_PER_REQUEST,
      1,
    ]);
    expect(groups.flat()).toEqual(ids);
    expect(idGroups([])).toEqual([]);
  });
});

describe("mapWithLimit", () => {
  it("keeps the order and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapWithLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5 - n));
      running -= 1;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBe(3);
  });

  it("handles no items", async () => {
    expect(await mapWithLimit([], 3, async (n: number) => n)).toEqual([]);
  });
});
