import { describe, expect, it } from "vitest";

import {
  INITIAL_CORRECTION_FORM_STATE,
  type CorrectionFormState,
  type CorrectionTargetOption,
} from "./form";
import {
  clampScreen,
  furthestScreen,
  nextScreen,
  previousScreen,
  readMarker,
  screenOf,
  screenState,
  withMarker,
} from "./screens";

const EVENT_ID = "22222222-2222-2222-2222-222222222222";
const TARGETS: readonly CorrectionTargetOption[] = [
  { id: EVENT_ID, type: "clock_in", occurredAtIso: "2026-09-27T06:00:00.000Z" },
];

const state = (fields: Partial<CorrectionFormState>): CorrectionFormState => ({
  ...INITIAL_CORRECTION_FORM_STATE,
  date: "2026-09-27",
  ...fields,
});

describe("screen order", () => {
  it("asks for the day between the kind and the moment", () => {
    expect(nextScreen("kind", true)).toBe("day");
    expect(nextScreen("day", true)).toBe("moment");
    expect(previousScreen("moment", true)).toBe("day");
  });

  it("skips the day when it came with the link", () => {
    expect(nextScreen("kind", false)).toBe("moment");
    expect(previousScreen("moment", false)).toBe("kind");
  });

  it("ends at both sides", () => {
    expect(previousScreen("kind", true)).toBeNull();
    expect(nextScreen("reason", true)).toBeNull();
  });

  it("shows each screen with its own state", () => {
    for (const askDay of [true, false]) {
      for (const screen of ["kind", "moment", "reason"] as const) {
        const at = screenState(screen, askDay);
        expect(screenOf(at.step, at.dayChosen)).toBe(screen);
      }
    }
    const day = screenState("day", true);
    expect(screenOf(day.step, day.dayChosen)).toBe("day");
    // From the first screen the day is asked again, unless it came with the link.
    expect(screenState("kind", true).dayChosen).toBe(false);
    expect(screenState("kind", false).dayChosen).toBe(true);
  });
});

describe("furthestScreen", () => {
  const ask = { askDay: true, tooEarly: false };

  it("stays on the first screen without a kind", () => {
    expect(furthestScreen(state({}), TARGETS, ask)).toBe("kind");
  });

  it("stops at the moment while it is incomplete", () => {
    expect(furthestScreen(state({ kind: "add" }), [], ask)).toBe("moment");
    expect(furthestScreen(state({ kind: "adjust" }), TARGETS, ask)).toBe("moment");
  });

  it("stops at the day when there is nothing on it to change", () => {
    expect(furthestScreen(state({ kind: "remove" }), [], ask)).toBe("day");
    expect(
      furthestScreen(state({ kind: "remove" }), [], { ...ask, askDay: false }),
    ).toBe("moment");
  });

  it("reaches the reason once the moment is complete", () => {
    const complete = state({ kind: "adjust", targetEventId: EVENT_ID, time: "08:05" });
    expect(furthestScreen(complete, TARGETS, ask)).toBe("reason");
    expect(furthestScreen(complete, TARGETS, { ...ask, tooEarly: true })).toBe(
      "moment",
    );
  });
});

describe("clampScreen", () => {
  it("keeps a screen the answers reach", () => {
    expect(clampScreen("kind", "reason", true)).toBe("kind");
    expect(clampScreen("moment", "moment", true)).toBe("moment");
  });

  it("never goes past the furthest one", () => {
    expect(clampScreen("reason", "moment", true)).toBe("moment");
    expect(clampScreen("reason", "kind", false)).toBe("kind");
  });

  it("has no day screen when the day came with the link", () => {
    expect(clampScreen("day", "reason", false)).toBe("kind");
  });
});

describe("history marker", () => {
  it("is added next to the router's own fields", () => {
    const marked = withMarker({ __NA: true }, { screen: "day", depth: 1 });
    expect(marked["__NA"]).toBe(true);
    expect(readMarker(marked)).toEqual({ screen: "day", depth: 1 });
  });

  it("works on an empty state", () => {
    expect(readMarker(withMarker(null, { screen: "kind", depth: 0 }))).toEqual({
      screen: "kind",
      depth: 0,
    });
  });

  it("ignores anything else", () => {
    expect(readMarker(null)).toBeNull();
    expect(readMarker({ __NA: true })).toBeNull();
    expect(readMarker({ cloxaWizard: { screen: "done", depth: 1 } })).toBeNull();
    expect(readMarker({ cloxaWizard: { screen: "day", depth: -1 } })).toBeNull();
  });
});
