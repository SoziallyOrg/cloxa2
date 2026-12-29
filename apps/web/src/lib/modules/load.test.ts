import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { CloxaClient } from "@cloxa/db";

import type { ClockEventRow } from "./events";
import { loadYearFacts } from "./load";

const ORG = "10000000-0000-4000-8000-000000000001";
const EMPLOYEE = "11111111-1111-4111-8111-111111111111";

function row(
  id: string,
  type: string,
  occurredAt: string,
  extra: Partial<ClockEventRow> = {},
): ClockEventRow {
  return {
    id,
    type,
    occurred_at: occurredAt,
    employee_id: EMPLOYEE,
    site_id: "site-1",
    source: "app",
    supersedes_event_id: null,
    correction_id: null,
    server_at: occurredAt,
    ...extra,
  };
}

interface Fake {
  client: CloxaClient;
  /** Rows given per page, per query kind. */
  pages: { events: number[]; corrections: number[] };
  scheduleCalls: { p_from: string; p_to: string }[];
}

/**
 * A client that applies the filters the loader sends (employee, source,
 * occurred_at/server_at lower bound, page start) to an in-memory table, so a
 * test fails when the loader asks for the wrong rows, not only when it
 * makes the wrong number of calls.
 */
function fakeClient(table: ClockEventRow[]): Fake {
  const pages: Fake["pages"] = { events: [], corrections: [] };
  const scheduleCalls: Fake["scheduleCalls"] = [];

  function from(name: string) {
    expect(name).toBe("clock_events");
    const filters: ((r: ClockEventRow) => boolean)[] = [];
    let correctionsOnly = false;
    let sortKey: "occurred_at" | "server_at" | null = null;
    const builder = {
      select: () => builder,
      eq: (column: string, value: string) => {
        // The indexes start with the organization: every read must name it.
        if (column === "organization_id") {
          expect(value).toBe(ORG);
          return builder;
        }
        if (column === "source") correctionsOnly = true;
        filters.push((r) => (r as unknown as Record<string, string>)[column] === value);
        return builder;
      },
      gte: (column: "occurred_at" | "server_at", value: string) => {
        sortKey = column;
        filters.push((r) => Date.parse(r[column] ?? "") >= Date.parse(value));
        return builder;
      },
      or: (filter: string) => {
        const next = /^(\w+)\.gt\."([^"]+)",id\.gt\."([^"]+)"$/.exec(filter);
        if (next) {
          const [, column, value, id] = next as unknown as [
            string,
            "occurred_at" | "server_at",
            string,
            string,
          ];
          filters.push((r) => (r[column] ?? "") > value || r.id > id);
        }
        return builder;
      },
      order: () => builder,
      limit: (size: number) => {
        const key = sortKey ?? "occurred_at";
        const data = table
          .filter((r) => filters.every((f) => f(r)))
          .sort(
            (x, y) =>
              Date.parse(x[key] ?? "") - Date.parse(y[key] ?? "") ||
              x.id.localeCompare(y.id),
          )
          .slice(0, size);
        (correctionsOnly ? pages.corrections : pages.events).push(data.length);
        return Promise.resolve({ data, error: null });
      },
    };
    return builder;
  }

  const client = {
    from,
    rpc: (name: string, args: { p_from: string; p_to: string }) => {
      expect(name).toBe("rpc_schedule_for");
      scheduleCalls.push({ p_from: args.p_from, p_to: args.p_to });
      return Promise.resolve({ data: [], error: null });
    },
  } as unknown as CloxaClient;
  return { client, pages, scheduleCalls };
}

describe("loadYearFacts planning chunks", () => {
  it("reads 1 Jan to the end of the quarter in three calls (summer)", async () => {
    const fake = fakeClient([]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-06-10T10:00:00Z"),
    );
    expect(fake.scheduleCalls).toEqual([
      { p_from: "2026-01-01", p_to: "2026-03-31" },
      { p_from: "2026-04-01", p_to: "2026-06-29" },
      { p_from: "2026-06-30", p_to: "2026-06-30" },
    ]);
    expect(facts.period.from).toBe("2026-01-01");
  });

  it("reads 1 Jan to 31 Dec in five calls, the last one Dec 27-31", async () => {
    const fake = fakeClient([]);
    await loadYearFacts(fake.client, ORG, EMPLOYEE, Date.parse("2026-12-15T10:00:00Z"));
    expect(fake.scheduleCalls).toHaveLength(5);
    expect(fake.scheduleCalls[0]).toEqual({ p_from: "2026-01-01", p_to: "2026-03-31" });
    expect(fake.scheduleCalls[4]).toEqual({ p_from: "2026-12-27", p_to: "2026-12-31" });
  });

  it("never asks for more than 90 days per call", async () => {
    const fake = fakeClient([]);
    await loadYearFacts(fake.client, ORG, EMPLOYEE, Date.parse("2026-12-15T10:00:00Z"));
    for (const call of fake.scheduleCalls) {
      const days = (Date.parse(call.p_to) - Date.parse(call.p_from)) / 86_400_000 + 1;
      expect(days).toBeLessThanOrEqual(90);
    }
  });
});

describe("loadYearFacts Brussels year boundary", () => {
  it("is still last year at 23:30 Brussels on 31 Dec (22:30Z)", async () => {
    const fake = fakeClient([]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-12-31T22:30:00Z"),
    );
    expect(facts.period.from).toBe("2026-01-01");
    expect(fake.scheduleCalls[0]?.p_from).toBe("2026-01-01");
  });

  it("is already the new year at 00:30 Brussels on 1 Jan (23:30Z)", async () => {
    const fake = fakeClient([]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-12-31T23:30:00Z"),
    );
    expect(facts.period.from).toBe("2027-01-01");
    expect(fake.scheduleCalls[0]).toEqual({ p_from: "2027-01-01", p_to: "2027-03-31" });
  });

  it("counts a shift that started at 00:10 Brussels on 1 Jan", async () => {
    const fake = fakeClient([
      row("a", "clock_in", "2026-12-31T23:10:00Z"),
      row("b", "clock_out", "2027-01-01T07:10:00Z"),
    ]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2027-01-01T12:00:00Z"),
    );
    expect(facts.shifts).toHaveLength(1);
    expect(facts.shifts[0]?.start).toBe(Date.parse("2026-12-31T23:10:00Z"));
  });

  it("leaves out a shift that ended before the window (more than a day before 1 Jan)", async () => {
    const fake = fakeClient([
      row("a", "clock_in", "2026-12-20T08:00:00Z"),
      row("b", "clock_out", "2026-12-20T16:00:00Z"),
    ]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2027-01-05T12:00:00Z"),
    );
    expect(facts.shifts).toHaveLength(0);
  });
});

describe("loadYearFacts corrections", () => {
  it("reads a correction whose occurred_at is before the window and lets it supersede", async () => {
    const fake = fakeClient([
      row("in", "clock_in", "2026-01-05T08:00:00Z"),
      row("out", "clock_out", "2026-01-05T16:00:00Z"),
      row("in2", "clock_in", "2025-12-20T08:00:00Z", {
        source: "correction",
        supersedes_event_id: "in",
        correction_id: "c1",
        server_at: "2026-01-06T09:00:00Z",
      }),
    ]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-02-01T10:00:00Z"),
    );
    // The original clock_in no longer counts; the shift starts at the corrected time.
    expect(facts.shifts).toHaveLength(1);
    expect(facts.shifts[0]?.start).toBe(Date.parse("2025-12-20T08:00:00Z"));
    expect(facts.shifts[0]?.edited).toBe(true);
  });

  it("does not read corrections the server stored before the window", async () => {
    const fake = fakeClient([
      row("old", "clock_in", "2025-06-01T08:00:00Z", {
        source: "correction",
        server_at: "2025-06-02T08:00:00Z",
      }),
    ]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-02-01T10:00:00Z"),
    );
    expect(facts.shifts).toHaveLength(0);
  });

  it("counts an event found by both reads once", async () => {
    const fake = fakeClient([
      row("in", "clock_in", "2026-01-05T08:00:00Z", {
        source: "correction",
        correction_id: "c1",
      }),
      row("out", "clock_out", "2026-01-05T16:00:00Z"),
    ]);
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-02-01T10:00:00Z"),
    );
    expect(facts.shifts).toHaveLength(1);
    expect(facts.shifts[0]?.netMs).toBe(8 * 3600_000);
  });
});

describe("loadYearFacts pagination", () => {
  function manyShifts(count: number): ClockEventRow[] {
    const rows: ClockEventRow[] = [];
    const start = Date.parse("2026-01-05T00:00:00Z");
    for (let i = 0; i < count; i += 1) {
      const at = new Date(start + i * 60_000).toISOString();
      rows.push(
        row(
          `e${String(i).padStart(5, "0")}`,
          i % 2 === 0 ? "clock_in" : "clock_out",
          at,
        ),
      );
    }
    return rows;
  }

  it("stops after a short first page", async () => {
    const fake = fakeClient(manyShifts(999));
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-02-01T10:00:00Z"),
    );
    expect(fake.pages.events).toEqual([999]);
    expect(fake.pages.corrections).toEqual([0]);
    expect(facts.shifts).toHaveLength(500);
  });

  it("asks for the next page after a full one and keeps every row", async () => {
    const fake = fakeClient(manyShifts(1500));
    const facts = await loadYearFacts(
      fake.client,
      ORG,
      EMPLOYEE,
      Date.parse("2026-02-01T10:00:00Z"),
    );
    expect(fake.pages.events).toEqual([1000, 500]);
    expect(facts.shifts).toHaveLength(750);
  });
});
