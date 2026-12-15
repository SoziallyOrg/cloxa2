import { describe, expect, it } from "vitest";

import {
  activePanelTab,
  groupPeople,
  hasLiveAttention,
  matchesTodayFilter,
  requestTiles,
  statusGroup,
  todayCounts,
  trackTone,
  type FilterablePerson,
} from "./today-board";

describe("statusGroup", () => {
  it("splits open shifts into working and break, the rest is idle", () => {
    expect(statusGroup({ open: true, onBreak: false })).toBe("working");
    expect(statusGroup({ open: true, onBreak: true })).toBe("break");
    expect(statusGroup({ open: false, onBreak: false })).toBe("idle");
  });
});

describe("trackTone", () => {
  it("is red only for an open shift that needs attention", () => {
    expect(trackTone({ open: true, hasAttention: true })).toBe("attention");
    expect(trackTone({ open: true, hasAttention: false })).toBe("working");
    expect(trackTone({ open: false, hasAttention: true })).toBe("done");
    expect(trackTone({ open: false, hasAttention: false })).toBe("done");
  });
});

describe("hasLiveAttention", () => {
  it("ignores a flag on a past shift, so someone working now stays working", () => {
    const live = hasLiveAttention([{ reason: "reviewShift" }]);
    expect(live).toBe(false);
    expect(trackTone({ open: true, hasAttention: live })).toBe("working");
  });

  it("counts any other reason, also next to a past-shift flag", () => {
    expect(hasLiveAttention([{ reason: "reviewShift" }, { reason: "longBreak" }])).toBe(
      true,
    );
    expect(hasLiveAttention([{ reason: "forgotClockOut" }])).toBe(true);
    expect(hasLiveAttention([])).toBe(false);
    expect(hasLiveAttention(undefined)).toBe(false);
  });
});

describe("groupPeople", () => {
  it("orders the groups and drops empty ones", () => {
    const grouped = groupPeople([
      { id: "a", group: "idle" as const },
      { id: "b", group: "working" as const },
      { id: "c", group: "break" as const },
      { id: "d", group: "working" as const },
    ]);
    expect(grouped.map((entry) => entry.group)).toEqual(["working", "break", "idle"]);
    expect(grouped[0]?.people.map((person) => person.id)).toEqual(["b", "d"]);
  });
});

describe("activePanelTab", () => {
  it("shows requests when some wait and nobody is selected", () => {
    expect(activePanelTab({ choice: null, selectedId: null, pendingCount: 2 })).toBe(
      "requests",
    );
  });

  it("shows requests when only flagged people (attention items) wait", () => {
    expect(
      activePanelTab({
        choice: null,
        selectedId: null,
        pendingCount: 0,
        flaggedCount: 1,
      }),
    ).toBe("requests");
  });

  it("shows the person hint when nothing waits", () => {
    expect(activePanelTab({ choice: null, selectedId: null, pendingCount: 0 })).toBe(
      "person",
    );
  });

  it("shows the person once one is selected, even with requests waiting", () => {
    expect(activePanelTab({ choice: null, selectedId: "x", pendingCount: 2 })).toBe(
      "person",
    );
  });

  it("keeps a tab the user picked", () => {
    expect(
      activePanelTab({ choice: "requests", selectedId: "x", pendingCount: 0 }),
    ).toBe("requests");
  });
});

describe("requestTiles", () => {
  it("shows one adjusted time", () => {
    expect(requestTiles([{ beforeLabel: "08:30", afterLabel: "08:00" }])).toEqual({
      was: "08:30",
      wordt: "08:00",
    });
  });

  it("has no 'was' for an added break and joins its two times", () => {
    expect(
      requestTiles([
        { beforeLabel: null, afterLabel: "12:00" },
        { beforeLabel: null, afterLabel: "12:30" },
      ]),
    ).toEqual({ was: null, wordt: "12:00–12:30" });
  });

  it("has no 'wordt' for a removed event", () => {
    expect(requestTiles([{ beforeLabel: "16:00", afterLabel: null }])).toEqual({
      was: "16:00",
      wordt: null,
    });
  });
});

describe("Vandaag status filters", () => {
  // Seven people with something to look at, but only two of them live: the
  // number and the filter must still be the same seven.
  const people: (FilterablePerson & { id: string })[] = [
    { id: "w1", group: "working", hasAttention: false },
    { id: "w2", group: "working", hasAttention: true },
    { id: "b1", group: "break", hasAttention: false },
    { id: "i1", group: "idle", hasAttention: true },
    { id: "i2", group: "idle", hasAttention: true },
    { id: "i3", group: "idle", hasAttention: false },
  ];

  it("counts working, break and idle as exclusive groups that add up to everybody", () => {
    const counts = todayCounts(people);
    expect(counts).toMatchObject({ working: 2, onBreak: 1, idle: 3 });
    expect(counts.working + counts.onBreak + counts.idle).toBe(people.length);
  });

  it("counts attention as a flag across the groups", () => {
    expect(todayCounts(people).attention).toBe(3);
  });

  it("shows exactly the counted people for every filter", () => {
    const counts = todayCounts(people);
    const shown = (filter: Parameters<typeof matchesTodayFilter>[1]) =>
      people.filter((person) => matchesTodayFilter(person, filter));
    expect(shown("werkt")).toHaveLength(counts.working);
    expect(shown("pauze")).toHaveLength(counts.onBreak);
    expect(shown("niet-bezig")).toHaveLength(counts.idle);
    expect(shown("aandacht").map((person) => person.id)).toEqual(["w2", "i1", "i2"]);
    expect(shown(null)).toHaveLength(people.length);
  });
});
