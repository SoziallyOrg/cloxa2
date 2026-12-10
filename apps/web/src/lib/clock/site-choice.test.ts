import { describe, expect, it } from "vitest";

import { canChooseSite, canOpenSitePicker, clockingSiteId } from "./site-choice";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const GONE = "00000000-0000-4000-8000-0000000000ff";

describe("clockingSiteId", () => {
  it("uses the only site without asking", () => {
    expect(
      clockingSiteId({
        siteIds: [A],
        state: "off",
        openShiftSiteId: null,
        chosenSiteId: null,
      }),
    ).toBe(A);
  });

  it("uses the chosen site while off, if it is still theirs", () => {
    expect(
      clockingSiteId({
        siteIds: [A, B],
        state: "off",
        openShiftSiteId: A,
        chosenSiteId: B,
      }),
    ).toBe(B);
    expect(
      clockingSiteId({
        siteIds: [A, B],
        state: "off",
        openShiftSiteId: null,
        chosenSiteId: GONE,
      }),
    ).toBeNull();
  });

  it("keeps an open shift at its own site, whatever the cookie says", () => {
    expect(
      clockingSiteId({
        siteIds: [A, B],
        state: "working",
        openShiftSiteId: A,
        chosenSiteId: B,
      }),
    ).toBe(A);
    expect(
      clockingSiteId({
        siteIds: [A, B],
        state: "on_break",
        openShiftSiteId: B,
        chosenSiteId: null,
      }),
    ).toBe(B);
  });

  it("falls back to the cookie when the open shift's site is gone", () => {
    expect(
      clockingSiteId({
        siteIds: [A, B],
        state: "working",
        openShiftSiteId: GONE,
        chosenSiteId: B,
      }),
    ).toBe(B);
  });
});

describe("canChooseSite", () => {
  it("allows any own site while off", () => {
    expect(
      canChooseSite({ siteIds: [A, B], state: "off", openShiftSiteId: A, siteId: B }),
    ).toBe(true);
  });

  it("never allows a site that isn't theirs", () => {
    expect(
      canChooseSite({
        siteIds: [A, B],
        state: "off",
        openShiftSiteId: null,
        siteId: GONE,
      }),
    ).toBe(false);
  });

  it("refuses a switch mid-shift", () => {
    expect(
      canChooseSite({
        siteIds: [A, B],
        state: "working",
        openShiftSiteId: A,
        siteId: B,
      }),
    ).toBe(false);
    expect(
      canChooseSite({
        siteIds: [A, B],
        state: "on_break",
        openShiftSiteId: A,
        siteId: B,
      }),
    ).toBe(false);
    expect(
      canChooseSite({
        siteIds: [A, B],
        state: "working",
        openShiftSiteId: A,
        siteId: A,
      }),
    ).toBe(true);
  });

  it("lets someone whose shift site is gone pick one to clock out at", () => {
    expect(
      canChooseSite({
        siteIds: [A, B],
        state: "working",
        openShiftSiteId: GONE,
        siteId: B,
      }),
    ).toBe(true);
  });
});

describe("canOpenSitePicker", () => {
  it("only for more than one site and only while off", () => {
    expect(canOpenSitePicker(2, "off")).toBe(true);
    expect(canOpenSitePicker(1, "off")).toBe(false);
    expect(canOpenSitePicker(2, "working")).toBe(false);
    expect(canOpenSitePicker(2, "on_break")).toBe(false);
  });
});
