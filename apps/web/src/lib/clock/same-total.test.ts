/**
 * The same shift, the same number, on every screen and in the export (ADR 020).
 * Each surface keeps its own code path; this holds them together.
 */
import { deriveShifts, type ClockEvent } from "@cloxa/domain";
import { describe, expect, it } from "vitest";

import { klokHero } from "@/components/clock/klok-hero";
import { weekTotalMs } from "@/components/clock/week-total";
import { buildHoursWeek } from "@/components/employee/hours-week";
import { serializeExportCsv } from "@/lib/exports/csv";
import { buildExportContent } from "@/lib/exports/snapshot";
import { ownDay } from "@/lib/kiosk/day";
import { weekCells, weekDays } from "@/lib/manage/week";

const HOUR = 3600_000;
const ORG = "10000000-0000-4000-8000-000000000001";
const SITE = "20000000-0000-4000-8000-0000000000a1";
const ANN = "40000000-0000-4000-8000-000000000001";
const MONDAY = "2026-12-07";

type Step = [Exclude<ClockEvent["type"], "void">, string];

function everywhere(steps: readonly Step[], nowIso: string, todayKey: string) {
  const now = Date.parse(nowIso);
  const events = steps.map(([type, iso], index): ClockEvent => ({
    id: `e${index}`,
    type,
    occurredAt: Date.parse(iso),
    employeeId: ANN,
    siteId: SITE,
    source: "app",
  }));
  const shifts = deriveShifts(events);
  const open = shifts.find((shift) => shift.open);
  const state = !open ? "off" : open.openBreak ? "on_break" : "working";
  const cells = weekCells({ days: weekDays(MONDAY), events, blocks: [], now });
  const content = buildExportContent({
    organizationId: ORG,
    createdBy: "00000000-0000-4000-8000-000000000001",
    generatedAt: now,
    period: { from: MONDAY, to: "2026-12-13" },
    siteIds: null,
    siteNames: new Map([[SITE, "Gent"]]),
    employees: [{ id: ANN, code: null, name: "Ann" }],
    events,
    planned: [],
  });
  const kiosk = ownDay(
    {
      weekStart: "2026-12-06T23:00:00Z",
      events: steps.map(([type, at]) => ({ type, at, corrected: false })),
    },
    state,
    now,
  );
  const hero = klokHero({
    state,
    since: open?.start ?? null,
    now,
    todayShifts: shifts,
    pending: [],
    planned: null,
  });
  return {
    uren: buildHoursWeek({ shifts, now, mondayKey: MONDAY, todayKey, planned: [] })
      .workedMs,
    vandaag: weekTotalMs(shifts, now),
    week: cells.reduce((sum, cell) => sum + cell.workedMs, 0),
    kiosk: kiosk.weekMs,
    klok: open
      ? hero.liveWorkedMs
      : shifts.reduce((sum, shift) => sum + shift.netMs, 0),
    content,
    hero,
    cells,
  };
}

const screens = (all: ReturnType<typeof everywhere>) => [
  all.uren,
  all.vandaag,
  all.week,
  all.kiosk,
  all.klok,
];

describe("one shift, one number", () => {
  it("counts a finished day in the minutes shown, export included", () => {
    const all = everywhere(
      [
        ["clock_in", "2026-12-07T07:00:50Z"],
        ["break_start", "2026-12-07T11:00:05Z"],
        ["break_end", "2026-12-07T11:30:55Z"],
        ["clock_out", "2026-12-07T15:30:10Z"],
      ],
      "2026-12-08T09:00:00Z",
      "2026-12-08",
    );
    expect(screens(all)).toEqual(Array(5).fill(8 * HOUR));
    const [row] = all.content.rows;
    expect([row?.worked_net_ms, row?.shifts[0]?.net_ms]).toEqual([8 * HOUR, 8 * HOUR]);
    // The recorded times keep their seconds.
    expect(row?.shifts[0]?.start_utc).toBe("2026-12-07T07:00:50.000Z");
    expect(serializeExportCsv(all.content)).toContain(";30;510;480;8,00;");
  });

  it("counts a forgotten stop for nothing, and says that the stop is missing", () => {
    const all = everywhere(
      [["clock_in", "2026-12-07T07:00:00Z"]],
      "2026-12-09T08:30:00Z",
      "2026-12-09",
    );
    expect(screens(all)).toEqual(Array(5).fill(0));
    expect(all.hero.main).toBe("Stop ontbreekt");
    expect(all.cells[0]).toMatchObject({ open: true, stopMissing: true });
    const [row] = all.content.rows;
    expect(row).toMatchObject({ worked_net_ms: 0, deviation_ms: null });
    expect(row?.shifts[0]).toMatchObject({ open: true, net_ms: null, end_utc: null });
  });

  it("agrees at 02:00 on a night shift that is still going on", () => {
    const all = everywhere(
      [["clock_in", "2026-12-07T21:00:20Z"]],
      "2026-12-08T01:00:00Z",
      "2026-12-08",
    );
    expect(screens(all)).toEqual(Array(5).fill(4 * HOUR));
    // On the day it started, not on the day it is now.
    expect(all.cells.map((cell) => cell.workedMs > 0)).toEqual([
      true,
      ...Array(6).fill(false),
    ]);
  });

  it("stands still during a break, everywhere", () => {
    const all = everywhere(
      [
        ["clock_in", "2026-12-07T07:00:00Z"],
        ["break_start", "2026-12-07T10:00:00Z"],
      ],
      "2026-12-07T10:45:00Z",
      MONDAY,
    );
    expect(screens(all)).toEqual(Array(5).fill(3 * HOUR));
  });
});
