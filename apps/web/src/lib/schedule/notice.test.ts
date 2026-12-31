import { describe, expect, it } from "vitest";

import { noticeDays, versionLines } from "./notice";

describe("noticeDays", () => {
  it("lists every day of the week with its blocks", () => {
    const days = noticeDays({ from: "2026-12-28", to: "2027-01-03" }, [
      {
        day: "2026-12-29",
        start_at: "2026-12-29T07:00:00Z",
        end_at: "2026-12-29T11:00:00Z",
      },
      {
        day: "2026-12-29",
        start_at: "2026-12-29T12:00:00Z",
        end_at: "2026-12-29T16:00:00Z",
      },
    ]);
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ key: "2026-12-28", hours: "Vrij" });
    expect(days[1]).toEqual({ key: "2026-12-29", hours: "08:00–12:00, 13:00–17:00" });
    expect(days[6]?.key).toBe("2027-01-03");
  });
});

describe("versionLines", () => {
  const block = { start: "08:00", end: "12:00" };

  it("names the days of a weekly schedule", () => {
    expect(
      versionLines({
        valid_from: "2026-12-28",
        day_change: false,
        pattern: { mon: [block], fri: [block, { start: "13:00", end: "16:00" }] },
      }),
    ).toEqual(["Maandag 08:00–12:00", "Vrijdag 08:00–12:00, 13:00–16:00"]);
    expect(
      versionLines({ valid_from: "2026-12-28", day_change: false, pattern: {} }),
    ).toEqual(["Geen werk gepland"]);
  });

  it("gives only the changed day of a one-day change", () => {
    const change = (blocks: (typeof block)[]) =>
      versionLines({
        valid_from: "2026-12-29",
        day_change: true,
        pattern: { mon: [block], exceptions: [{ date: "2026-12-29", blocks }] },
      });
    expect(change([block])).toEqual(["08:00–12:00"]);
    expect(change([])).toEqual(["Vrij"]);
  });
});
