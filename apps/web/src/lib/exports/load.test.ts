import { describe, expect, it, vi } from "vitest";

import type { CloxaClient } from "@cloxa/db";

vi.mock("server-only", () => ({}));

const { loadSnapshotInput } = await import("./load");
const { buildExportContent } = await import("./snapshot");

const ORG = "10000000-0000-4000-8000-000000000001";
const SITE = "20000000-0000-4000-8000-0000000000a1";
const ANN = "40000000-0000-4000-8000-000000000001";
const BOB = "40000000-0000-4000-8000-000000000002";
const CAS = "40000000-0000-4000-8000-000000000003";

type Row = Record<string, unknown>;

/**
 * Just enough of the Supabase query builder for the loader: `eq`, `in` and
 * `not(..., "is", null)`, `gte` and `lt` filter the rows, `range` pages them, `or` starts
 * after the last row of a page and, like PostgREST, one response never holds more than
 * 1000. Ordering is ignored, so tables here are listed in page order.
 * `planRows` answers rpc_schedules_for, `rpcData` every other rpc.
 */
function fakeClient(
  tables: Record<string, Row[]>,
  rpcData: unknown = [],
  planRows: Row[] = [],
): CloxaClient {
  function query(rows: Row[]) {
    let current = rows;
    let [first, last] = [0, 999];
    const builder = {
      select: () => builder,
      order: () => builder,
      range(from: number, to: number) {
        [first, last] = [from, to];
        return builder;
      },
      gte(column: string, value: string) {
        current = current.filter(
          (row) => row[column] === undefined || String(row[column]) >= value,
        );
        return builder;
      },
      or(filter: string) {
        const next = /^(\w+)\.gt\."([^"]+)",id\.gt\."([^"]+)"$/.exec(filter);
        if (next) {
          const [, column, value, id] = next as unknown as string[];
          current = current.filter(
            (row) =>
              String(row[column!]) > value! ||
              (String(row[column!]) === value && String(row.id) > id!),
          );
        }
        return builder;
      },
      limit(size: number) {
        [first, last] = [0, size - 1];
        return builder;
      },
      lt(column: string, value: string) {
        current = current.filter(
          (row) => row[column] === undefined || String(row[column]) < value,
        );
        return builder;
      },
      lte(column: string, value: string) {
        current = current.filter((row) => String(row[column]) <= value);
        return builder;
      },
      eq(column: string, value: unknown) {
        current = current.filter((row) => row[column] === value);
        return builder;
      },
      in(column: string, values: readonly unknown[]) {
        current = current.filter((row) => values.includes(row[column]));
        return builder;
      },
      not(column: string) {
        current = current.filter((row) => row[column] !== null);
        return builder;
      },
      then(resolve: (result: { data: Row[]; error: null }) => unknown) {
        const data = current.slice(first, Math.min(last + 1, first + 1000));
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return builder;
  }
  return {
    from: (table: string) => query(tables[table] ?? []),
    rpc: (fn: string) =>
      fn === "rpc_schedules_for"
        ? query(planRows)
        : Promise.resolve({ data: rpcData, error: null }),
  } as unknown as CloxaClient;
}

const employee = (id: string, name: string, statute: string) => ({
  id,
  organization_id: ORG,
  display_name: name,
  employee_code: null,
  statute,
});
const assignment = (id: string) => ({
  organization_id: ORG,
  site_id: SITE,
  employee_id: id,
});
const agency = (id: string, name: string) => ({
  organization_id: ORG,
  employee_id: id,
  module: "interim",
  data: { agency_name: name },
});

describe("loadSnapshotInput", () => {
  it("keeps only interim workers of the chosen agency in an agency export", async () => {
    const client = fakeClient({
      sites: [{ id: SITE, name: "Gent", organization_id: ORG }],
      site_assignments: [assignment(ANN), assignment(BOB), assignment(CAS)],
      employees: [
        employee(ANN, "Ann", "interim"),
        employee(BOB, "Bob", "interim"),
        // Same agency, but not an interim worker (data from before the rule).
        employee(CAS, "Cas", "bediende"),
      ],
      org_modules: [
        { organization_id: ORG, module: "interim", enabled: true, config: {} },
      ],
      employee_module_data: [
        agency(ANN, "Uitzend A"),
        agency(BOB, "Uitzend B"),
        agency(CAS, "Uitzend A"),
      ],
    });

    const input = await loadSnapshotInput(client, {
      organizationId: ORG,
      createdBy: "00000000-0000-4000-8000-000000000001",
      generatedAt: Date.parse("2026-10-01T08:00:00Z"),
      period: { from: "2026-09-01", to: "2026-09-30" },
      siteIds: null,
      withModules: true,
      interimAgency: "Uitzend A",
    });

    expect(input.employees.map((person) => person.id)).toEqual([ANN]);
    expect(input.modules?.interimAgency).toBe("Uitzend A");
    expect(input.modules?.enabled.map(({ module }) => module.id)).toEqual(["interim"]);
  });

  it("leaves modules out entirely when none is asked for", async () => {
    const client = fakeClient({
      sites: [{ id: SITE, name: "Gent", organization_id: ORG }],
      site_assignments: [assignment(ANN)],
      employees: [employee(ANN, "Ann", "interim")],
      org_modules: [
        { organization_id: ORG, module: "interim", enabled: true, config: {} },
      ],
    });
    const input = await loadSnapshotInput(client, {
      organizationId: ORG,
      createdBy: "00000000-0000-4000-8000-000000000001",
      generatedAt: 0,
      period: { from: "2026-09-01", to: "2026-09-30" },
      siteIds: null,
    });
    expect(input.modules).toBeNull();
    expect(input.employees).toHaveLength(1);
  });

  it("reads every event of a period with more than one page", async () => {
    // Three at every instant, so the first page ends in the middle of one.
    const events = Array.from({ length: 2500 }, (_, at) => ({
      id: String(at).padStart(8, "0"),
      type: at % 2 === 0 ? "clock_in" : "clock_out",
      occurred_at: new Date(
        Date.parse("2026-09-01T06:00:00Z") + Math.floor(at / 3) * 60_000,
      ).toISOString(),
      server_at: "2026-09-02T06:00:00.000Z",
      employee_id: ANN,
      site_id: SITE,
      organization_id: ORG,
      source: "app",
      supersedes_event_id: null,
      correction_id: null,
      work_location: null,
    }));
    const client = fakeClient({
      sites: [{ id: SITE, name: "Gent", organization_id: ORG }],
      site_assignments: [assignment(ANN)],
      employees: [employee(ANN, "Ann", "bediende")],
      clock_events: events,
    });
    const input = await loadSnapshotInput(client, {
      organizationId: ORG,
      createdBy: "00000000-0000-4000-8000-000000000001",
      generatedAt: Date.parse("2026-10-01T08:00:00Z"),
      period: { from: "2026-09-01", to: "2026-09-30" },
      siteIds: null,
    });
    expect(input.events.map((event) => event.id)).toEqual(events.map(({ id }) => id));
  });

  it("cuts events and corrections at the moment the export is generated", async () => {
    const CORRECTION_NOW = "c0000000-0000-4000-8000-000000000001";
    const CORRECTION_LATER = "c0000000-0000-4000-8000-000000000002";
    const event = (id: string, serverAt: string) => ({
      id,
      type: "clock_in",
      occurred_at: "2026-09-01T06:00:00.000Z",
      server_at: serverAt,
      employee_id: ANN,
      site_id: SITE,
      organization_id: ORG,
      source: "app",
      supersedes_event_id: null,
      correction_id: null,
      work_location: null,
    });
    const raw = (id: string, decidedAt: string) => ({
      id,
      employee_id: ANN,
      kind: "add",
      origin: "manager",
      status: "approved",
      requested_at: "2026-10-01T07:00:00.000Z",
      requested_by: { name: "Olivia", role: "owner" },
      reason: "x",
      decided_at: decidedAt,
      decided_by: { name: "Olivia", role: "owner" },
      decision_note: null,
      originals: [],
      results: [],
      proposed: [],
    });
    const client = fakeClient(
      {
        sites: [{ id: SITE, name: "Gent", organization_id: ORG }],
        site_assignments: [assignment(ANN)],
        employees: [employee(ANN, "Ann", "bediende")],
        clock_events: [
          event("e1000000-0000-4000-8000-000000000001", "2026-09-01T06:00:00.000Z"),
          event("e1000000-0000-4000-8000-000000000002", "2026-10-01T08:00:01.000Z"),
        ],
      },
      [
        raw(CORRECTION_NOW, "2026-10-01T08:00:00.000Z"),
        raw(CORRECTION_LATER, "2026-10-01T08:00:00.001Z"),
      ],
    );
    const input = await loadSnapshotInput(client, {
      organizationId: ORG,
      createdBy: "00000000-0000-4000-8000-000000000001",
      generatedAt: Date.parse("2026-10-01T08:00:00Z"),
      period: { from: "2026-09-01", to: "2026-09-30" },
      siteIds: null,
      withCorrections: true,
    });
    expect(input.events.map((event) => event.id)).toEqual([
      "e1000000-0000-4000-8000-000000000001",
    ]);
    expect(input.corrections?.map((correction) => correction.id)).toEqual([
      CORRECTION_NOW,
    ]);
  });

  it("keeps the corrections of someone who has no clock-in or assignment in scope, and drops one whose events were not all read", async () => {
    const SEEN = "e1000000-0000-4000-8000-000000000001";
    const MISSING = "e1000000-0000-4000-8000-0000000000ff";
    const raw = (id: string, employeeId: string, resultId: string | null) => ({
      id,
      employee_id: employeeId,
      kind: "add",
      origin: "manager",
      status: "approved",
      requested_at: "2026-09-02T07:00:00.000Z",
      requested_by: { name: "Olivia", role: "owner" },
      reason: "x",
      decided_at: "2026-09-02T07:00:00.000Z",
      decided_by: { name: "Olivia", role: "owner" },
      decision_note: null,
      originals: [],
      results:
        resultId === null
          ? []
          : [
              {
                id: resultId,
                type: "clock_out",
                occurred_at: "2026-09-02T06:00:00.000Z",
                site_id: SITE,
                supersedes_event_id: null,
              },
            ],
      proposed: [],
    });
    const client = fakeClient(
      {
        sites: [{ id: SITE, name: "Gent", organization_id: ORG }],
        site_assignments: [assignment(ANN)],
        employees: [employee(ANN, "Ann", "bediende"), employee(CAS, "Cas", "bediende")],
        clock_events: [
          {
            id: SEEN,
            type: "clock_out",
            occurred_at: "2026-09-02T06:00:00.000Z",
            server_at: "2026-09-02T07:00:00.000Z",
            employee_id: CAS,
            site_id: SITE,
            organization_id: ORG,
            source: "correction",
            supersedes_event_id: null,
            correction_id: "c0000000-0000-4000-8000-000000000001",
            work_location: null,
          },
        ],
      },
      [
        raw("c0000000-0000-4000-8000-000000000001", CAS, SEEN),
        raw("c0000000-0000-4000-8000-000000000002", ANN, MISSING),
      ],
    );
    const input = await loadSnapshotInput(client, {
      organizationId: ORG,
      createdBy: "00000000-0000-4000-8000-000000000001",
      generatedAt: Date.parse("2026-10-01T08:00:00Z"),
      period: { from: "2026-09-01", to: "2026-09-30" },
      siteIds: null,
      withCorrections: true,
    });
    expect(input.employees.map((person) => person.id).sort()).toEqual(
      [ANN, CAS].sort(),
    );
    expect(input.corrections?.map((correction) => correction.id)).toEqual([
      "c0000000-0000-4000-8000-000000000001",
    ]);
  });

  const many = (count: number) =>
    Array.from(
      { length: count },
      (_, at) => `40000000-0000-4000-8000-${String(at).padStart(12, "0")}`,
    );
  const september = {
    organizationId: ORG,
    createdBy: "00000000-0000-4000-8000-000000000001",
    generatedAt: Date.parse("2026-10-01T08:00:00Z"),
    period: { from: "2026-09-01", to: "2026-09-30" },
    siteIds: null,
  };

  it("reads on to a stop that came days after the period", async () => {
    const event = (id: string, type: string, at: string) => ({
      id: `e1000000-0000-4000-8000-00000000000${id}`,
      type,
      occurred_at: at,
      server_at: at,
      employee_id: ANN,
      site_id: SITE,
      organization_id: ORG,
      source: "app",
      supersedes_event_id: null,
      correction_id: null,
      work_location: null,
    });
    const client = fakeClient({
      sites: [{ id: SITE, name: "Gent", organization_id: ORG }],
      employees: [employee(ANN, "Ann", "student")],
      org_modules: [
        { organization_id: ORG, module: "student", enabled: true, config: {} },
      ],
      clock_events: [
        event("1", "clock_in", "2026-09-30T06:00:00.000Z"),
        // Past the two days read after the period.
        event("2", "clock_out", "2026-10-04T06:00:00.000Z"),
        event("3", "clock_in", "2026-10-04T07:00:00.000Z"),
      ],
    });
    const options = {
      ...september,
      generatedAt: Date.parse("2026-10-10T08:00:00Z"),
      withModules: true,
    };
    const input = await loadSnapshotInput(client, options);
    expect(input.events.map((row) => row.type)).toEqual(["clock_in", "clock_out"]);
    const [row] = buildExportContent(input).rows;
    expect(row?.shifts[0]).toMatchObject({ open: false, net_ms: 96 * 3600_000 });
    // The year-to-date column of the student module counts it as well.
    expect(row?.modules?.student?.year_to_date_net_ms).toBe(96 * 3600_000);
  });

  it("keeps the whole plan when it is longer than one response", async () => {
    // 16 people x 30 days x 3 blocks = 1440 rows.
    const ids = many(16);
    const plan = ids.flatMap((id) =>
      Array.from({ length: 90 }, (_, at) => ({
        employee_id: id,
        day: `2026-09-${String(Math.floor(at / 3) + 1).padStart(2, "0")}`,
        start_at: "2026-09-01T06:00:00+00:00",
        end_at: "2026-09-01T08:00:00+00:00",
      })),
    );
    const client = fakeClient(
      {
        site_assignments: ids.map(assignment),
        employees: ids.map((id) => employee(id, id, "bediende")),
      },
      [],
      plan,
    );
    const input = await loadSnapshotInput(client, september);
    expect(input.planned).toHaveLength(1440);
    expect(input.planned.filter((block) => block.employeeId === ids[15])).toHaveLength(
      90,
    );
  });

  it("lists people without a clock-in past the 1000th site assignment", async () => {
    const ids = many(1050);
    const client = fakeClient({
      site_assignments: ids.map(assignment),
      employees: ids.map((id) => employee(id, id, "bediende")),
    });
    const input = await loadSnapshotInput(client, september);
    expect(input.employees).toHaveLength(1050);
  });
});
