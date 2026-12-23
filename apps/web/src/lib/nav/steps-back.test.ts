import { describe, expect, it } from "vitest";

import { stepsBack } from "./steps-back";

const at = (path: string) => ({ url: `https://cloxa.test${path}` });

describe("stepsBack", () => {
  it("finds the list right before this page, whatever its filters", () => {
    const entries = [at("/manage"), at("/manage/team?site=1"), at("/manage/x")];
    expect(stepsBack(entries, 2, "/manage/team")).toBe(1);
  });

  it("skips other views of the same page (older weeks, wizard steps)", () => {
    const entries = [
      at("/manage/team"),
      at("/p/1"),
      at("/p/1?tot=a"),
      at("/p/1?tot=b"),
    ];
    expect(stepsBack(entries, 3, "/manage/team")).toBe(3);
  });

  it("says no when another page is in between, or when it was never visited", () => {
    const entries = [at("/manage/team"), at("/manage/week"), at("/p/1")];
    expect(stepsBack(entries, 2, "/manage/team")).toBe(0);
    expect(stepsBack([at("/p/1")], 0, "/manage/team")).toBe(0);
  });

  it("does not guess when the browser hides an address", () => {
    expect(stepsBack([at("/a"), { url: null }, at("/p/1")], 2, "/a")).toBe(0);
  });
});
