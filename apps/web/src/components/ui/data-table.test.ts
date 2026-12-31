import { describe, expect, it } from "vitest";

import { isRowControl } from "./DataTable";

/** A stand-in for a DOM node whose `closest` finds a control (or nothing). */
function target(control: object | null): EventTarget {
  return { closest: () => control } as unknown as EventTarget;
}

const inRow = { contains: () => true };

describe("isRowControl", () => {
  it("is true for a click on a button or link inside the row", () => {
    expect(isRowControl(target({}), inRow)).toBe(true);
  });

  it("is false for a click on plain cell content", () => {
    expect(isRowControl(target(null), inRow)).toBe(false);
  });

  it("ignores a control that wraps the whole row from outside", () => {
    expect(isRowControl(target({}), { contains: () => false })).toBe(false);
  });

  it("is false for a target without closest (text nodes, null)", () => {
    expect(isRowControl(null, inRow)).toBe(false);
    expect(isRowControl({} as EventTarget, inRow)).toBe(false);
  });
});
