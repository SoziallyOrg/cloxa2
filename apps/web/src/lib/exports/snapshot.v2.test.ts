import { describe, expect, it } from "vitest";

import type { ClockEvent } from "@cloxa/domain";

import { canonicalJson } from "./canonical";
import { exportContentSchema } from "./content";
import type { RawCorrection } from "./corrections";
import { buildExportContent, type SnapshotInput } from "./snapshot";

const ORG = "10000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-000000000001";
const SITE_A = "20000000-0000-4000-8000-0000000000a1";
const ANN = "40000000-0000-4000-8000-000000000001";
const BOB = "40000000-0000-4000-8000-000000000002";

const CLOCK_IN = "e1000000-0000-4000-8000-000000000001";
const CLOCK_OUT = "e1000000-0000-4000-8000-000000000002";
const CLOCK_OUT_2 = "e1000000-0000-4000-8000-000000000003";
const CORRECTION = "c0000000-0000-4000-8000-000000000001";
const REJECTED = "c0000000-0000-4000-8000-000000000002";
const OUTSIDE = "c0000000-0000-4000-8000-000000000003";

function event(
  id: string,
  employeeId: string,
  type: ClockEvent["type"],
  iso: string,
  extra: Partial<ClockEvent> = {},
): ClockEvent {
  return {
    id,
    type,
    occurredAt: Date.parse(iso),
    employeeId,
    siteId: SITE_A,
    source: "app",
    ...extra,
  };
}

const events = [
  event(CLOCK_IN, ANN, "clock_in", "2026-09-03T06:00:00Z"),
  event(CLOCK_OUT, ANN, "clock_out", "2026-09-03T14:00:00Z"),
  event(CLOCK_OUT_2, ANN, "clock_out", "2026-09-03T15:00:00Z", {
    source: "correction",
    supersedesEventId: CLOCK_OUT,
  }),
];

function rawCorrection(
  id: string,
  overrides: Partial<RawCorrection> = {},
): RawCorrection {
  return {
    id,
    employee_id: ANN,
    kind: "adjust",
    origin: "manager",
    status: "approved",
    requested_at: "2026-09-04T07:00:00.000Z",
    requested_by: { name: "Olivia Eigenaar", role: "owner" },
    reason: "Vergeten uit te klokken",
    decided_at: "2026-09-04T07:00:00.000Z",
    decided_by: { name: "Olivia Eigenaar", role: "owner" },
    decision_note: null,
    originals: [
      {
        id: CLOCK_OUT,
        type: "clock_out",
        occurred_at: "2026-09-03T14:00:00.000Z",
        site_id: SITE_A,
      },
    ],
    results: [
      {
        id: CLOCK_OUT_2,
        type: "clock_out",
        occurred_at: "2026-09-03T15:00:00.000Z",
        site_id: SITE_A,
        supersedes_event_id: CLOCK_OUT,
      },
    ],
    proposed: [
      {
        target_event_id: CLOCK_OUT,
        type: null,
        site_id: null,
        occurred_at: "2026-09-03T15:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

function input(overrides: Partial<SnapshotInput> = {}): SnapshotInput {
  return {
    organizationId: ORG,
    createdBy: USER,
    generatedAt: Date.parse("2026-09-10T08:00:00Z"),
    period: { from: "2026-09-01", to: "2026-09-05" },
    siteIds: null,
    siteNames: new Map([[SITE_A, "Gent"]]),
    employees: [
      { id: BOB, code: "B-2", name: "Bob" },
      { id: ANN, code: "A-1", name: "Ann" },
    ],
    events,
    planned: [],
    ...overrides,
  };
}

describe("buildExportContent, v2", () => {
  it("stays v1 without a correction history, and has no references", () => {
    const content = buildExportContent(input());
    expect(content.format_version).toBe("cloxa.export.v1");
    expect(content).not.toHaveProperty("corrections");
    expect(JSON.stringify(content)).not.toContain("correction_ids");
  });

  it("is v2 with a (possibly empty) history", () => {
    const content = buildExportContent(input({ corrections: [] }));
    expect(content.format_version).toBe("cloxa.export.v2");
    expect(content).toMatchObject({ corrections: [] });
    expect(content.rows[0]?.shifts[0]).toMatchObject({
      edited: true,
      correction_ids: [],
    });
    expect(exportContentSchema.parse(content)).toEqual(content);
  });

  it("lists approved and rejected corrections and points the edited shift at the approved one", () => {
    const rejected = rawCorrection(REJECTED, {
      status: "rejected",
      origin: "employee",
      requested_at: "2026-09-05T07:00:00.000Z",
      requested_by: { name: "Ann", role: "employee" },
      decision_note: "Klopt niet",
      results: [],
    });
    const content = buildExportContent(
      input({ corrections: [rejected, rawCorrection(CORRECTION)] }),
    );
    expect(content.format_version).toBe("cloxa.export.v2");
    if (content.format_version !== "cloxa.export.v2") return;

    expect(content.corrections.map((correction) => correction.id)).toEqual([
      CORRECTION,
      REJECTED,
    ]);
    const [shift] = content.rows[0]?.shifts ?? [];
    expect(shift?.edited).toBe(true);
    // Only the approved correction explains the edit.
    expect(shift?.correction_ids).toEqual([CORRECTION]);
    expect(content.corrections[1]).toMatchObject({
      decision: "rejected",
      decision_note: "Klopt niet",
      origin: "employee",
    });
    expect(exportContentSchema.parse(content)).toEqual(content);
  });

  it("leaves out corrections that touch nothing in the period, unless an entry points at them", () => {
    const outside = rawCorrection(OUTSIDE, {
      originals: [
        {
          id: "e1000000-0000-4000-8000-0000000000aa",
          type: "clock_in",
          occurred_at: "2026-08-20T06:00:00.000Z",
          site_id: SITE_A,
        },
      ],
      results: [],
      proposed: [
        {
          target_event_id: "e1000000-0000-4000-8000-0000000000aa",
          type: null,
          site_id: null,
          occurred_at: "2026-08-20T05:00:00.000Z",
        },
      ],
    });
    const content = buildExportContent(input({ corrections: [outside] }));
    if (content.format_version !== "cloxa.export.v2") throw new Error("v2");
    expect(content.corrections).toEqual([]);

    // A night shift that began on the last day of the period has its clock-out
    // corrected on the next day: the entry points at the correction, so the
    // correction is listed although its instants lie after the period.
    const night = buildExportContent(
      input({
        period: { from: "2026-09-03", to: "2026-09-03" },
        events: [
          event(CLOCK_IN, ANN, "clock_in", "2026-09-03T20:00:00Z"),
          event(CLOCK_OUT, ANN, "clock_out", "2026-09-04T04:00:00Z"),
          event(CLOCK_OUT_2, ANN, "clock_out", "2026-09-04T05:00:00Z", {
            source: "correction",
            supersedesEventId: CLOCK_OUT,
          }),
        ],
        corrections: [
          rawCorrection(CORRECTION, {
            originals: [
              {
                id: CLOCK_OUT,
                type: "clock_out",
                occurred_at: "2026-09-04T04:00:00.000Z",
                site_id: SITE_A,
              },
            ],
            results: [
              {
                id: CLOCK_OUT_2,
                type: "clock_out",
                occurred_at: "2026-09-04T05:00:00.000Z",
                site_id: SITE_A,
                supersedes_event_id: CLOCK_OUT,
              },
            ],
          }),
        ],
      }),
    );
    if (night.format_version !== "cloxa.export.v2") throw new Error("v2");
    expect(night.rows[0]?.shifts[0]?.correction_ids).toEqual([CORRECTION]);
    expect(night.corrections.map((correction) => correction.id)).toEqual([CORRECTION]);
  });

  it("does not list corrections of people who are not in the export", () => {
    const content = buildExportContent(
      input({
        employees: [{ id: BOB, code: "B-2", name: "Bob" }],
        corrections: [rawCorrection(CORRECTION)],
      }),
    );
    if (content.format_version !== "cloxa.export.v2") throw new Error("v2");
    expect(content.corrections).toEqual([]);
  });

  it("gives the same signed bytes whatever order the database returned things in", () => {
    const list = [
      rawCorrection(REJECTED, { status: "rejected", results: [] }),
      rawCorrection(CORRECTION),
    ];
    const one = canonicalJson(buildExportContent(input({ corrections: list })));
    const two = canonicalJson(
      buildExportContent(
        input({
          corrections: [...list].reverse(),
          events: [...events].reverse(),
          employees: [
            { id: ANN, code: "A-1", name: "Ann" },
            { id: BOB, code: "B-2", name: "Bob" },
          ],
        }),
      ),
    );
    expect(two).toBe(one);
  });

  it("never carries an e-mail address: actors are a name and a role", () => {
    const content = buildExportContent(
      input({ corrections: [rawCorrection(CORRECTION)] }),
    );
    expect(JSON.stringify(content)).not.toMatch(/@/);
    if (content.format_version !== "cloxa.export.v2") throw new Error("v2");
    expect(Object.keys(content.corrections[0]?.requested_by ?? {}).sort()).toEqual([
      "name",
      "role",
    ]);
  });

  it("lists a correction under a site list only when one of its sides is at a listed site", () => {
    const SITE_B = "20000000-0000-4000-8000-0000000000a2";
    const atB = rawCorrection(REJECTED, {
      originals: [
        {
          id: CLOCK_OUT,
          type: "clock_out",
          occurred_at: "2026-09-03T14:00:00.000Z",
          site_id: SITE_B,
        },
      ],
      results: [
        {
          id: CLOCK_OUT_2,
          type: "clock_out",
          occurred_at: "2026-09-03T15:00:00.000Z",
          site_id: SITE_B,
          supersedes_event_id: CLOCK_OUT,
        },
      ],
    });
    const atBoth = rawCorrection(OUTSIDE, {
      originals: [
        {
          id: CLOCK_OUT,
          type: "clock_out",
          occurred_at: "2026-09-03T14:00:00.000Z",
          site_id: SITE_A,
        },
      ],
      results: [
        {
          id: CLOCK_OUT_2,
          type: "clock_out",
          occurred_at: "2026-09-03T15:00:00.000Z",
          site_id: SITE_B,
          supersedes_event_id: CLOCK_OUT,
        },
      ],
    });
    const corrections = [rawCorrection(CORRECTION), atB, atBoth];
    const names = new Map([
      [SITE_A, "Gent"],
      [SITE_B, "Brugge"],
    ]);
    for (const siteIds of [[SITE_A], [SITE_B], [SITE_A, SITE_B], null]) {
      const content = buildExportContent(
        input({ siteIds, siteNames: names, corrections }),
      );
      if (content.format_version !== "cloxa.export.v2") throw new Error("v2");
      for (const correction of content.corrections) {
        const sides = correction.changes.flatMap((change) => [
          change.original,
          change.new,
        ]);
        const wanted = siteIds ?? [SITE_A, SITE_B];
        expect(
          sides.some((side) => side !== null && wanted.includes(side.site_id)),
        ).toBe(true);
      }
    }
    const onlyB = buildExportContent(
      input({ siteIds: [SITE_B], siteNames: names, corrections }),
    );
    if (onlyB.format_version !== "cloxa.export.v2") throw new Error("v2");
    expect(onlyB.corrections.map((correction) => correction.id).sort()).toEqual(
      [REJECTED, OUTSIDE].sort(),
    );
    // The one that touches both sites is whole, with its site-A side.
    expect(
      onlyB.corrections.find((correction) => correction.id === OUTSIDE)?.changes[0]
        ?.original?.site_id,
    ).toBe(SITE_A);
  });

  describe("ties shifts to corrections by event ids", () => {
    const E = (n: number) => `e2000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const side = (
      id: string,
      iso: string,
      type: "clock_out" | "clock_in" | "void" = "clock_out",
    ) => ({
      id,
      type,
      occurred_at: iso,
      site_id: SITE_A,
    });
    const run = (
      events: ClockEvent[],
      corrections: RawCorrection[],
      period = { from: "2026-09-01", to: "2026-09-05" },
    ) => {
      const content = buildExportContent(input({ events, corrections, period }));
      if (content.format_version !== "cloxa.export.v2") throw new Error("v2");
      return content;
    };

    it("flags a shift whose clock-out was removed (now open) and lists the correction", () => {
      const content = run(
        [
          event(E(1), ANN, "clock_in", "2026-09-03T06:00:00Z"),
          event(E(2), ANN, "clock_out", "2026-09-03T14:00:00Z"),
          event(E(3), ANN, "void", "2026-09-03T14:00:00Z", {
            source: "correction",
            supersedesEventId: E(2),
          }),
        ],
        [
          rawCorrection(CORRECTION, {
            kind: "remove",
            originals: [side(E(2), "2026-09-03T14:00:00.000Z")],
            results: [
              {
                ...side(E(3), "2026-09-03T14:00:00.000Z", "void"),
                supersedes_event_id: E(2),
              },
            ],
            proposed: [],
          }),
        ],
      );
      const [shift] = content.rows[0]?.shifts ?? [];
      expect(shift).toMatchObject({
        open: true,
        edited: true,
        correction_ids: [CORRECTION],
      });
    });

    it("keeps every correction of a chain of adjustments", () => {
      const content = run(
        [
          event(E(1), ANN, "clock_in", "2026-09-03T06:00:00Z"),
          event(E(2), ANN, "clock_out", "2026-09-03T14:00:00Z"),
          event(E(3), ANN, "clock_out", "2026-09-03T15:00:00Z", {
            source: "correction",
            supersedesEventId: E(2),
          }),
          event(E(4), ANN, "clock_out", "2026-09-03T11:00:00Z", {
            source: "correction",
            supersedesEventId: E(3),
          }),
        ],
        [
          rawCorrection(CORRECTION, {
            originals: [side(E(2), "2026-09-03T14:00:00.000Z")],
            results: [
              { ...side(E(3), "2026-09-03T15:00:00.000Z"), supersedes_event_id: E(2) },
            ],
          }),
          rawCorrection(REJECTED, {
            requested_at: "2026-09-05T07:00:00.000Z",
            originals: [side(E(3), "2026-09-03T15:00:00.000Z")],
            results: [
              { ...side(E(4), "2026-09-03T11:00:00.000Z"), supersedes_event_id: E(3) },
            ],
          }),
        ],
      );
      expect(content.rows[0]?.shifts[0]?.correction_ids).toEqual([
        CORRECTION,
        REJECTED,
      ]);
    });

    it("does not blame an unrelated later shift for an instant that falls inside it", () => {
      const content = run(
        [
          event(E(1), ANN, "clock_in", "2026-09-03T06:00:00Z"),
          event(E(2), ANN, "clock_out", "2026-09-03T14:00:00Z"),
          event(E(3), ANN, "clock_out", "2026-09-03T10:00:00Z", {
            source: "correction",
            supersedesEventId: E(2),
          }),
          event(E(4), ANN, "clock_in", "2026-09-03T11:00:00Z"),
          event(E(5), ANN, "clock_out", "2026-09-03T16:00:00Z"),
        ],
        [
          rawCorrection(CORRECTION, {
            originals: [side(E(2), "2026-09-03T14:00:00.000Z")],
            results: [
              { ...side(E(3), "2026-09-03T10:00:00.000Z"), supersedes_event_id: E(2) },
            ],
          }),
        ],
      );
      const [first, second] = content.rows[0]?.shifts ?? [];
      expect(first).toMatchObject({ edited: true, correction_ids: [CORRECTION] });
      expect(second).toMatchObject({ edited: false, correction_ids: [] });
    });

    it("lists a rejected request about a night shift that ends after the period", () => {
      const content = run(
        [
          event(E(1), ANN, "clock_in", "2026-09-05T20:00:00Z"),
          event(E(2), ANN, "clock_out", "2026-09-06T04:00:00Z"),
        ],
        [
          rawCorrection(REJECTED, {
            status: "rejected",
            origin: "employee",
            requested_at: "2026-09-06T07:00:00.000Z",
            originals: [side(E(2), "2026-09-06T04:00:00.000Z")],
            results: [],
            proposed: [
              {
                target_event_id: E(2),
                type: null,
                site_id: null,
                occurred_at: "2026-09-06T05:00:00.000Z",
              },
            ],
          }),
        ],
      );
      expect(content.corrections.map((c) => c.id)).toEqual([REJECTED]);
      // A rejected request changed nothing: listed, not referenced.
      expect(content.rows[0]?.shifts[0]).toMatchObject({
        edited: false,
        correction_ids: [],
      });
    });
  });
});
