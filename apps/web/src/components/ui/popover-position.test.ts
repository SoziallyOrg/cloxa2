import { describe, expect, it } from "vitest";

import { placePopover, type PopoverRect } from "./popover-position";

const viewport = { width: 400, height: 800 };
const trigger = (top: number): PopoverRect => ({
  top,
  bottom: top + 48,
  left: 20,
  right: 120,
});

describe("placePopover", () => {
  it("opens below the trigger, aligned to its left edge", () => {
    const result = placePopover({
      trigger: trigger(100),
      panel: { width: 200, height: 160 },
      viewport,
      align: "start",
    });
    expect(result).toMatchObject({ placement: "below", top: 152, left: 20 });
  });

  it("aligns the right edges for align end", () => {
    const result = placePopover({
      trigger: trigger(100),
      panel: { width: 200, height: 160 },
      viewport,
      align: "end",
    });
    expect(result.left).toBe(8); // 120 - 200 would leave the screen
  });

  it("flips above near the bottom edge", () => {
    const result = placePopover({
      trigger: trigger(700),
      panel: { width: 200, height: 160 },
      viewport,
      align: "start",
    });
    expect(result.placement).toBe("above");
    expect(result.top).toBe(700 - 4 - 160);
  });

  it("stays below when above is no roomier", () => {
    const result = placePopover({
      trigger: trigger(30),
      panel: { width: 200, height: 900 },
      viewport,
      align: "start",
    });
    expect(result.placement).toBe("below");
    expect(result.maxHeight).toBe(800 - 78 - 4 - 8);
  });

  it("places a tall panel above and keeps it inside the width", () => {
    const result = placePopover({
      trigger: { top: 700, bottom: 748, left: 350, right: 390 },
      panel: { width: 240, height: 600 },
      viewport,
      align: "start",
    });
    expect(result.placement).toBe("above");
    expect(result.maxHeight).toBe(700 - 4 - 8);
    expect(result.top).toBe(700 - 4 - 600);
    expect(result.left).toBe(400 - 240 - 8);
  });
});
