import { describe, expect, it } from "vitest";

import { countLabel } from "./count-label";

describe("countLabel", () => {
  it("shows the number itself up to 99", () => {
    expect([1, 12, 99].map(countLabel)).toEqual(["1", "12", "99"]);
  });
  it("stays two digits wide above that", () => {
    expect([100, 2048].map(countLabel)).toEqual(["99+", "99+"]);
  });
});
