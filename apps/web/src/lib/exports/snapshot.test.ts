import { describe, expect, it } from "vitest";

import type { ClockEvent } from "@cloxa/domain";
import { enabledModules } from "@cloxa/modules";

import { canonicalJson } from "./canonical";
import { exportContentSchema, exportContentV2Schema } from "./content";
import { serializeExportCsv } from "./csv";
import { sha256Hex } from "./signing";
import { buildExportContent, type SnapshotInput } from "./snapshot";

const ORG = "10000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-000000000001";
const SITE_A = "20000000-0000-4000-8000-0000000000a1";
const SITE_B = "20000000-0000-4000-8000-0000000000a2";
const ANN = "40000000-0000-4000-8000-000000000001";
const BOB = "40000000-0000-4000-8000-000000000002";

let counter = 0;
function event(
  employeeId: string,
  type: ClockEvent["type"],
  iso: string,
  extra: Partial<ClockEvent> = {},
): ClockEvent {
  counter += 1;
  return {
    id: `ev-${String(counter).padStart(3, "0")}`,
    type,
    occurredAt: Date.parse(iso),
    employeeId,
    siteId: SITE_A,
    source: "app",
    ...extra,
  };
}

function input(overrides: Partial<SnapshotInput>): SnapshotInput {
  return {
    organizationId: ORG,
    createdBy: USER,
    generatedAt: Date.parse("2026-09-10T08:00:00Z"),
    period: { from: "2026-09-01", to: "2026-09-05" },
    siteIds: null,
    siteNames: new Map([
      [SITE_A, "Gent"],
      [SITE_B, "Brugge"],
    ]),
    employees: [
      { id: BOB, code: "B-2", name: "Bob" },
      { id: ANN, code: "A-1", name: "Ann" },
    ],
    events: [],
    planned: [],
    ...overrides,
  };
}

describe("buildExportContent", () => {
  it("puts an overnight shift on the day it started and compares it with the plan", () => {
    const content = buildExportContent(
      input({
        events: [
          event(ANN, "clock_in", "2026-09-01T20:00:00Z"),
          event(ANN, "break_start", "2026-09-01T23:00:00Z"),
          event(ANN, "break_end", "2026-09-01T23:30:00Z"),
          event(ANN, "clock_out", "2026-09-02T04:00:00Z"),
        ],
        planned: [
          {
            employeeId: ANN,
            day: "2026-09-01",
            start: Date.parse("2026-09-01T20:00:00Z"),
            end: Date.parse("2026-09-02T04:00:00Z"),
          },
        ],
      }),
    );

    expect(content.rows).toHaveLength(1);
    const [row] = content.rows;
    expect(row).toMatchObject({
      day: "2026-09-01",
      employee_id: ANN,
      employee_code: "A-1",
      employee_name: "Ann",
      planned_ms: 8 * 3600_000,
      worked_net_ms: 7.5 * 3600_000,
      deviation_ms: -30 * 60_000,
      edited: false,
    });
    expect(row?.shifts).toEqual([
      {
        site_id: SITE_A,
        site_name: "Gent",
        start_utc: "2026-09-01T20:00:00.000Z",
        end_utc: "2026-09-02T04:00:00.000Z",
        start_local: "2026-09-01T22:00:00+02:00",
        end_local: "2026-09-02T06:00:00+02:00",
        break_ms: 30 * 60_000,
        gross_ms: 8 * 3600_000,
        net_ms: 7.5 * 3600_000,
        edited: false,
        open: false,
        overnight: true,
      },
    ]);
    expect(exportContentSchema.parse(content)).toEqual(content);
  });

  it("flags a shift a correction moved an event of", () => {
    const original = event(ANN, "clock_out", "2026-09-03T14:00:00Z");
    const content = buildExportContent(
      input({
        events: [
          event(ANN, "clock_in", "2026-09-03T06:00:00Z"),
          original,
          event(ANN, "clock_out", "2026-09-03T15:00:00Z", {
            source: "correction",
            supersedesEventId: original.id,
          }),
        ],
      }),
    );

    expect(content.rows[0]?.shifts[0]).toMatchObject({
      end_utc: "2026-09-03T15:00:00.000Z",
      gross_ms: 9 * 3600_000,
      edited: true,
    });
    expect(content.rows[0]?.edited).toBe(true);
  });

  it("flags a shift a correction removed a break from", () => {
    const breakStart = event(ANN, "break_start", "2026-09-04T10:00:00Z");
    const breakEnd = event(ANN, "break_end", "2026-09-04T10:30:00Z");
    const content = buildExportContent(
      input({
        events: [
          event(ANN, "clock_in", "2026-09-04T06:00:00Z"),
          breakStart,
          breakEnd,
          event(ANN, "clock_out", "2026-09-04T14:00:00Z"),
          event(ANN, "void", "2026-09-04T10:00:00Z", {
            source: "correction",
            supersedesEventId: breakStart.id,
          }),
          event(ANN, "void", "2026-09-04T10:30:00Z", {
            source: "correction",
            supersedesEventId: breakEnd.id,
          }),
        ],
      }),
    );

    expect(content.rows[0]?.shifts[0]).toMatchObject({ break_ms: 0, edited: true });
  });

  it("keeps only shifts that started in the period at a selected site", () => {
    const content = buildExportContent(
      input({
        siteIds: [SITE_A],
        events: [
          // Started on 31 August (Brussels): belongs to the previous period.
          event(ANN, "clock_in", "2026-08-31T20:00:00Z"),
          event(ANN, "clock_out", "2026-09-01T02:00:00Z"),
          event(BOB, "clock_in", "2026-09-02T06:00:00Z", { siteId: SITE_B }),
          event(BOB, "clock_out", "2026-09-02T14:00:00Z", { siteId: SITE_B }),
          event(BOB, "clock_in", "2026-09-03T06:00:00Z"),
        ],
      }),
    );

    expect(content.site_ids).toEqual([SITE_A]);
    expect(content.rows).toHaveLength(1);
    expect(content.rows[0]).toMatchObject({ employee_id: BOB, day: "2026-09-03" });
    expect(content.rows[0]?.shifts[0]).toMatchObject({
      open: true,
      end_utc: null,
      end_local: null,
    });
  });

  it("adds planned days without a shift and sorts by name, then day", () => {
    const content = buildExportContent(
      input({
        events: [
          event(BOB, "clock_in", "2026-09-01T06:00:00Z"),
          event(BOB, "clock_out", "2026-09-01T10:00:00Z"),
        ],
        planned: [
          {
            employeeId: ANN,
            day: "2026-09-05",
            start: Date.parse("2026-09-05T06:00:00Z"),
            end: Date.parse("2026-09-05T14:00:00Z"),
          },
          {
            employeeId: ANN,
            day: "2026-09-02",
            start: Date.parse("2026-09-02T06:00:00Z"),
            end: Date.parse("2026-09-02T10:00:00Z"),
          },
          {
            employeeId: ANN,
            day: "2026-09-06",
            start: Date.parse("2026-09-06T06:00:00Z"),
            end: Date.parse("2026-09-06T10:00:00Z"),
          },
        ],
      }),
    );

    expect(content.rows.map((row) => [row.employee_name, row.day])).toEqual([
      ["Ann", "2026-09-02"],
      ["Ann", "2026-09-05"],
      ["Bob", "2026-09-01"],
    ]);
    expect(content.rows[1]).toMatchObject({
      shifts: [],
      planned_ms: 8 * 3600_000,
      worked_net_ms: 0,
      deviation_ms: -8 * 3600_000,
    });
  });

  it("measures a fall-back night by real elapsed time", () => {
    const content = buildExportContent(
      input({
        period: { from: "2026-10-25", to: "2026-10-25" },
        events: [
          event(ANN, "clock_in", "2026-10-24T22:30:00Z"),
          event(ANN, "clock_out", "2026-10-25T07:00:00Z"),
        ],
      }),
    );

    expect(content.rows[0]?.shifts[0]).toMatchObject({
      start_local: "2026-10-25T00:30:00+02:00",
      end_local: "2026-10-25T08:00:00+01:00",
      gross_ms: 8.5 * 3600_000,
      overnight: false,
    });
  });

  it("adds module columns per employee-day, only for the modules that apply", () => {
    const content = buildExportContent(
      input({
        period: { from: "2026-09-01", to: "2026-09-01" },
        events: [
          event(ANN, "clock_in", "2026-09-01T06:00:00Z", { workLocation: "home" }),
          event(ANN, "clock_out", "2026-09-01T10:00:00Z"),
          event(BOB, "clock_in", "2026-09-01T07:00:00Z", { workLocation: "site" }),
          event(BOB, "clock_out", "2026-09-01T11:00:00Z"),
        ],
        modules: {
          enabled: enabledModules([
            { module: "telework", enabled: true, config: {} },
            { module: "student", enabled: true, config: {} },
            { module: "interim", enabled: true, config: {} },
          ]),
          statutes: new Map([
            [ANN, "student"],
            [BOB, "interim"],
          ]),
          data: new Map([[BOB, new Map([["interim", { agency_name: "Uitzend NV" }]])]]),
          yearEvents: new Map([
            [
              ANN,
              [
                event(ANN, "clock_in", "2026-02-02T08:00:00Z"),
                event(ANN, "clock_out", "2026-02-02T10:00:00Z"),
                event(ANN, "clock_in", "2026-09-01T06:00:00Z"),
                event(ANN, "clock_out", "2026-09-01T10:00:00Z"),
              ],
            ],
          ]),
          interimAgency: null,
        },
      }),
    );

    expect(content.modules).toEqual(["interim", "student", "telework"]);
    expect(content).not.toHaveProperty("interim_agency");
    const [ann, bob] = content.rows;
    expect(ann?.modules).toEqual({
      student: { quarter: "2026-Q3", year_to_date_net_ms: 6 * 3600_000 },
      telework: { home_shifts: 1, site_shifts: 0 },
    });
    expect(bob?.modules).toEqual({
      interim: { agency_name: "Uitzend NV", agency_reference: null },
      telework: { home_shifts: 0, site_shifts: 1 },
    });
    expect(exportContentSchema.safeParse(content).success).toBe(true);
  });

  it("names the agency of an agency export, and has no modules without any on", () => {
    const agency = buildExportContent(
      input({
        modules: {
          enabled: enabledModules([{ module: "interim", enabled: true, config: {} }]),
          statutes: new Map(),
          data: new Map(),
          yearEvents: new Map(),
          interimAgency: "Uitzend NV",
        },
      }),
    );
    expect(agency.interim_agency).toBe("Uitzend NV");
    expect(agency.modules).toEqual(["interim"]);

    const plain = buildExportContent(input({ modules: null }));
    expect(plain).not.toHaveProperty("modules");
  });

  it("accepts the additive optional module keys in v1, and nothing else new", () => {
    const base = buildExportContent(input({}));
    const withModules = {
      ...base,
      modules: ["interim"],
      interim_agency: "Uitzend NV",
      rows: [
        {
          day: "2026-09-01",
          employee_id: ANN,
          employee_code: null,
          employee_name: "Ann",
          shifts: [],
          planned_ms: 0,
          worked_net_ms: 0,
          deviation_ms: 0,
          edited: false,
          modules: { interim: { agency_name: "Uitzend NV", agency_reference: null } },
        },
      ],
    };
    expect(exportContentSchema.safeParse(withModules).success).toBe(true);
    expect(exportContentSchema.safeParse({ ...withModules, other: 1 }).success).toBe(
      false,
    );
    expect(
      exportContentSchema.safeParse({ ...withModules, interim_agency: "Uitzend\nNV" })
        .success,
    ).toBe(false);
    expect(
      exportContentSchema.safeParse({ ...withModules, modules: ["ciao"] }).success,
    ).toBe(false);
  });

  it("writes the header the database checks", () => {
    const content = buildExportContent(input({ siteIds: null }));
    expect(content).toEqual({
      format_version: "cloxa.export.v1",
      organization_id: ORG,
      created_by: USER,
      generated_at: "2026-09-10T08:00:00.000Z",
      period: { from: "2026-09-01", to: "2026-09-05", timezone: "Europe/Brussels" },
      site_ids: null,
      rows: [],
    });
  });
});

describe("buildExportContent for staff who work at more than one site", () => {
  const plannedDay = (employeeId: string, day: string) => ({
    employeeId,
    day,
    start: Date.parse(`${day}T06:00:00Z`),
    end: Date.parse(`${day}T14:00:00Z`),
  });

  // Ann (flexi) is planned 08:00-16:00 Brussels on four days and works at
  // both sites; Bob (overuren) works only at A.
  //   1 Sep: a full day at A · 2 Sep: a full day at B · 3 Sep: A, then B
  //   4 Sep: planned, worked nowhere
  const multiSite = (siteIds: readonly string[] | null): SnapshotInput =>
    input({
      siteIds,
      events: [
        event(ANN, "clock_in", "2026-09-01T06:00:00Z"),
        event(ANN, "clock_out", "2026-09-01T14:00:00Z"),
        event(ANN, "clock_in", "2026-09-02T06:00:00Z", { siteId: SITE_B }),
        event(ANN, "clock_out", "2026-09-02T14:00:00Z", { siteId: SITE_B }),
        event(ANN, "clock_in", "2026-09-03T06:00:00Z"),
        event(ANN, "clock_out", "2026-09-03T10:00:00Z"),
        event(ANN, "clock_in", "2026-09-03T10:30:00Z", { siteId: SITE_B }),
        event(ANN, "clock_out", "2026-09-03T14:30:00Z", { siteId: SITE_B }),
        event(BOB, "clock_in", "2026-09-01T06:00:00Z"),
        event(BOB, "clock_out", "2026-09-01T15:00:00Z"),
      ],
      planned: [
        plannedDay(ANN, "2026-09-01"),
        plannedDay(ANN, "2026-09-02"),
        plannedDay(ANN, "2026-09-03"),
        plannedDay(ANN, "2026-09-04"),
        plannedDay(BOB, "2026-09-01"),
      ],
      modules: {
        enabled: enabledModules([
          { module: "overuren", enabled: true, config: {} },
          { module: "flexi", enabled: true, config: {} },
        ]),
        statutes: new Map([
          [ANN, "flexi"],
          [BOB, "other"],
        ]),
        data: new Map(),
        yearEvents: new Map(),
        interimAgency: null,
      },
      corrections: [],
    });

  const H = 3600_000;

  it("gives no row for a day worked only at a site outside the export", () => {
    const content = buildExportContent(multiSite([SITE_A]));
    expect(content.format_version).toBe("cloxa.export.v2");
    expect(
      content.rows.filter((row) => row.employee_id === ANN).map((row) => row.day),
    ).toEqual(["2026-09-01", "2026-09-03", "2026-09-04"]);
    // The other site's export has the day, compared with the plan as before.
    const other = buildExportContent(multiSite([SITE_B]));
    expect(other.rows.find((row) => row.day === "2026-09-02")).toMatchObject({
      employee_id: ANN,
      planned_ms: 8 * H,
      worked_net_ms: 8 * H,
      deviation_ms: 0,
    });
  });

  it("keeps the work at the export's sites on a split day, without plan or deviation", () => {
    const content = buildExportContent(multiSite([SITE_A]));
    const rows = new Map(
      content.rows.map((row) => [`${row.employee_name} ${row.day}`, row]),
    );
    const split = rows.get("Ann 2026-09-03");
    expect(split).toMatchObject({
      planned_ms: null,
      worked_net_ms: 4 * H,
      deviation_ms: null,
    });
    expect(split?.shifts.map((shift) => shift.site_id)).toEqual([SITE_A]);
    // Flexi has no plan to compare with either.
    expect(split?.modules).toEqual({
      flexi: {
        planned_start_local: null,
        planned_end_local: null,
        differs_from_planned: null,
      },
    });
    // Days without work elsewhere are compared as before, absence included.
    expect(rows.get("Ann 2026-09-01")).toMatchObject({
      planned_ms: 8 * H,
      deviation_ms: 0,
    });
    expect(rows.get("Ann 2026-09-04")).toMatchObject({
      planned_ms: 8 * H,
      worked_net_ms: 0,
      deviation_ms: -8 * H,
    });
    expect(rows.get("Bob 2026-09-01")).toMatchObject({
      planned_ms: 8 * H,
      deviation_ms: 1 * H,
      modules: { overuren: { above_planned_ms: 1 * H } },
    });
    expect(exportContentV2Schema.safeParse(content).success).toBe(true);

    const csv = serializeExportCsv(content).split("\r\n");
    const splitLine = csv.find((line) => line.startsWith("2026-09-03;A-1;Ann;"));
    expect(splitLine?.split(";").slice(12, 16)).toEqual(["", "", "", ""]);
  });

  it("leaves overuren empty on a split day", () => {
    const base = multiSite([SITE_A]);
    const modules = base.modules;
    if (modules === null || modules === undefined) throw new Error("fixture modules");
    const content = buildExportContent({
      ...base,
      modules: { ...modules, statutes: new Map([[ANN, "other"]]) },
    });
    const byDay = new Map(
      content.rows
        .filter((row) => row.employee_id === ANN)
        .map((row) => [row.day, row.modules]),
    );
    expect(byDay.get("2026-09-03")).toEqual({ overuren: { above_planned_ms: null } });
    expect(byDay.get("2026-09-01")).toEqual({ overuren: { above_planned_ms: 0 } });
  });

  it("allows an empty plan only in a site-filtered v2 export, and only with an empty deviation", () => {
    const content = buildExportContent(multiSite([SITE_A]));
    expect(exportContentSchema.safeParse(content).success).toBe(true);
    expect(exportContentSchema.safeParse({ ...content, site_ids: null }).success).toBe(
      false,
    );
    const halfNull = content.rows.map((row) =>
      row.planned_ms === null ? { ...row, deviation_ms: 0 } : row,
    );
    expect(exportContentSchema.safeParse({ ...content, rows: halfNull }).success).toBe(
      false,
    );
    // v1 rows never had it.
    const v1 = buildExportContent({ ...multiSite([SITE_A]), corrections: null });
    expect(v1.format_version).toBe("cloxa.export.v1");
    const [first] = v1.rows;
    expect(
      exportContentSchema.safeParse({
        ...v1,
        rows: [{ ...first, planned_ms: null, deviation_ms: null }],
      }).success,
    ).toBe(false);
  });

  it("keeps an org-wide export byte-identical", () => {
    counter = 0;
    const content = buildExportContent(multiSite(null));
    const bytes = (text: string) => new TextEncoder().encode(text);
    expect(sha256Hex(bytes(canonicalJson(content)))).toBe(
      "22573f12e4dee0d222113fee49bfeea2f7c98e6f26c98b33ba50a144a50fc27c",
    );
    expect(sha256Hex(bytes(serializeExportCsv(content)))).toBe(
      "d9768e47af8129de44fbbc0806128e19623dc55a50c8e01d536c0d56223dab29",
    );
  });
});
