import { describe, expect, it } from "vitest";

import { shownDevices } from "./filter";

const devices = [
  { id: "a", site_id: "north", status: "active" },
  { id: "b", site_id: "north", status: "revoked" },
  { id: "c", site_id: "south", status: "active" },
];

const ids = (siteId: string | null, show: string | null) =>
  shownDevices(devices, siteId, show).map((device) => device.id);

describe("shownDevices", () => {
  it("shows the tablets in use by default, in the given order", () => {
    expect(ids(null, null)).toEqual(["a", "c"]);
  });

  it("shows the revoked ones, or all of them, when asked", () => {
    expect(ids(null, "ingetrokken")).toEqual(["b"]);
    expect(ids(null, "alle")).toEqual(["a", "b", "c"]);
  });

  it("narrows to one location", () => {
    expect(ids("north", null)).toEqual(["a"]);
    expect(ids("south", "ingetrokken")).toEqual([]);
  });
});
