import { describe, expect, it } from "vitest";

import { idGroups, IDS_PER_REQUEST } from "./groups";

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
