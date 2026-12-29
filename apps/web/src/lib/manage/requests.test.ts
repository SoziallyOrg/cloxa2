import { describe, expect, it } from "vitest";

import { actorLine, loadRequests, resolveActorName } from "./requests";

const names = new Map([["u1", "Jan"]]);

describe("resolveActorName", () => {
  it("uses the employee name of that user", () => {
    expect(resolveActorName(names, "u1")).toBe("Jan");
  });
  it("falls back for unknown users and null", () => {
    expect(resolveActorName(names, "u2")).toBe("een beheerder");
    expect(resolveActorName(names, null)).toBe("een beheerder");
  });
});

describe("actorLine", () => {
  const base = {
    employeeName: "Anna",
    requestedByName: "Jan",
    decidedByName: null,
    status: "pending" as const,
  };
  it("names no decider for a withdrawn request", () => {
    expect(
      actorLine({
        ...base,
        origin: "employee",
        status: "pending",
        decidedByName: "Anna",
      }),
    ).toBeNull();
  });

  it("a manager correction names the manager only", () => {
    expect(
      actorLine({
        ...base,
        origin: "manager",
        status: "approved",
        decidedByName: "Jan",
      }),
    ).toBe("Aangepast door Jan");
  });
  it("an employee request names both once decided", () => {
    expect(
      actorLine({
        ...base,
        origin: "employee",
        status: "approved",
        decidedByName: "Jan",
      }),
    ).toBe("Gevraagd door Anna · goedgekeurd door Jan");
    expect(
      actorLine({
        ...base,
        origin: "employee",
        status: "rejected",
        decidedByName: "Jan",
      }),
    ).toBe("Gevraagd door Anna · geweigerd door Jan");
  });
  it("an open employee request has no line", () => {
    expect(actorLine({ ...base, origin: "employee" })).toBeNull();
  });
});

type Row = Record<string, unknown>;

/** Just enough of the query builder for `loadRequests`. */
function fakeSupabase(tables: Record<string, Row[]>) {
  const inSizes: { column: string; size: number }[] = [];
  function query(rows: Row[]) {
    let current = rows;
    let limit = 1000;
    const sorts: { column: string; ascending: boolean }[] = [];
    const where = (keep: (row: Row) => boolean) => {
      current = current.filter(keep);
    };
    const time = (value: unknown) => Date.parse(String(value));
    const builder = {
      select: () => builder,
      eq(column: string, value: unknown) {
        where((row) => row[column] === value);
        return builder;
      },
      neq(column: string, value: unknown) {
        where((row) => row[column] !== value);
        return builder;
      },
      in(column: string, values: readonly unknown[]) {
        inSizes.push({ column, size: values.length });
        where((row) => values.includes(row[column]));
        return builder;
      },
      gte(column: string, value: string) {
        where((row) => time(row[column]) >= time(value));
        return builder;
      },
      lte(column: string, value: string) {
        where((row) => time(row[column]) <= time(value));
        return builder;
      },
      order(column: string, options?: { ascending?: boolean }) {
        sorts.push({ column, ascending: options?.ascending ?? true });
        return builder;
      },
      limit(count: number) {
        limit = count;
        return builder;
      },
      then(resolve: (result: { data: Row[]; error: null }) => unknown) {
        const sorted = current.toSorted((a, b) => {
          for (const { column, ascending } of sorts) {
            const [x, y] = [String(a[column]), String(b[column])];
            if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        });
        return Promise.resolve({ data: sorted.slice(0, limit), error: null }).then(
          resolve,
        );
      },
    };
    return builder;
  }
  const client = {
    from: (table: string) => query(tables[table] ?? []),
  } as unknown as Parameters<typeof loadRequests>[0];
  return { client, inSizes };
}

const event = (
  id: string,
  type: string,
  time: string,
  extra: { supersedes?: string; correction?: string } = {},
): Row => ({
  id,
  organization_id: "org",
  type,
  occurred_at: `2026-12-07T${time}:00+00:00`,
  employee_id: "anna",
  site_id: "site",
  source: extra.correction ? "correction" : "app",
  supersedes_event_id: extra.supersedes ?? null,
  correction_id: extra.correction ?? null,
});

const request = (overrides: Row): Row => ({
  id: "r1",
  organization_id: "org",
  employee_id: "anna",
  kind: "adjust",
  status: "approved",
  target_event_ids: ["out"],
  proposed: {
    events: [{ target_event_id: "out", occurred_at: "2026-12-07T16:14:00+00:00" }],
  },
  reason: "x",
  decision_note: null,
  created_at: "2026-12-08T08:00:00+00:00",
  decided_at: "2026-12-08T09:00:00+00:00",
  offline: false,
  origin: "employee",
  requested_by: "user-anna",
  decided_by: "user-jan",
  ...overrides,
});

// Brussels is UTC+1 in December: 09:00 to 16:29.
const morning = event("in", "clock_in", "08:00");
const evening = event("out", "clock_out", "15:29");
const moved = event("out-2", "clock_out", "16:14", {
  supersedes: "out",
  correction: "r1",
});
const movedAgain = event("out-3", "clock_out", "17:00", {
  supersedes: "out-2",
  correction: "r2",
});

async function decided(row: Row, events: Row[]) {
  const { client } = fakeSupabase({
    correction_requests: [row],
    clock_events: events,
  });
  const [model] = await loadRequests(client, "org", "decided");
  return model;
}

describe("loadRequests, was and wordt of a decided request", () => {
  it("shows an approved change of time", async () => {
    await expect(
      decided(request({}), [morning, evening, moved]),
    ).resolves.toMatchObject({
      was: "16:29",
      wordt: "17:14",
      resultingShiftLabel: "09:00–17:14",
    });
  });

  it("keeps the removed time of an approved removal", async () => {
    const gone = event("gone", "void", "15:29", {
      supersedes: "out",
      correction: "r1",
    });
    await expect(
      decided(request({ kind: "remove", proposed: {} }), [morning, evening, gone]),
    ).resolves.toMatchObject({ was: "16:29", wordt: null });
  });

  it("does not count an approved addition twice", async () => {
    const added = event("new", "clock_out", "15:29", { correction: "r1" });
    const row = request({
      kind: "add",
      target_event_ids: [],
      proposed: {
        events: [
          {
            type: "clock_out",
            occurred_at: "2026-12-07T15:29:00+00:00",
            site_id: "site",
          },
        ],
      },
    });
    await expect(decided(row, [morning, added])).resolves.toMatchObject({
      was: null,
      wordt: "16:29",
      resultingShiftLabel: "09:00–16:29",
    });
  });

  it("shows what a rejected change asked", async () => {
    await expect(
      decided(request({ status: "rejected" }), [morning, evening]),
    ).resolves.toMatchObject({ was: "16:29", wordt: "17:14" });
  });

  it("still does when the time was changed after the rejection", async () => {
    const later = event("out-9", "clock_out", "17:00", {
      supersedes: "out",
      correction: "r2",
    });
    await expect(
      decided(request({ status: "rejected" }), [morning, evening, later]),
    ).resolves.toMatchObject({ was: "16:29", wordt: "17:14" });
  });

  it("is not changed by a later correction of the same time", async () => {
    await expect(
      decided(request({}), [morning, evening, moved, movedAgain]),
    ).resolves.toMatchObject({
      was: "16:29",
      wordt: "17:14",
      resultingShiftLabel: "09:00–17:14",
    });
  });
});

describe("loadRequests, an open question", () => {
  // Brussels is UTC+1 in December 2026; the 7th is a Monday.
  const pending = (overrides: Row) =>
    request({ status: "pending", decided_at: null, decided_by: null, ...overrides });
  const shift = [
    event("in", "clock_in", "07:00"),
    event("bs", "break_start", "11:00"),
    event("be", "break_end", "11:30"),
    event("out", "clock_out", "16:00"),
  ];
  async function open(row: Row, events: Row[], tables: Record<string, Row[]> = {}) {
    const { client } = fakeSupabase({
      correction_requests: [pending(row)],
      clock_events: events,
      ...tables,
    });
    return (await loadRequests(client, "org", "pending"))[0];
  }

  it("says that a whole shift goes, with its day and every time", async () => {
    await expect(
      open(
        { kind: "remove", proposed: {}, target_event_ids: ["in", "bs", "be", "out"] },
        shift,
      ),
    ).resolves.toMatchObject({
      kindLabel: "Hele dienst verwijderen",
      was: "08:00–17:00",
      wordt: null,
      removes:
        "Dit verdwijnt op maandag 7 december: de hele dienst 08:00–17:00, met pauze 12:00–12:30.",
      resultingShiftLabel: null,
    });
  });

  it("says that a pause goes, and what is left of the shift", async () => {
    await expect(
      open({ kind: "remove", proposed: {}, target_event_ids: ["bs", "be"] }, shift),
    ).resolves.toMatchObject({
      kindLabel: "Pauze verwijderen",
      was: "12:00–12:30",
      removes: "Dit verdwijnt op maandag 7 december: de pauze 12:00–12:30.",
      resultingShiftLabel: "08:00–17:00",
    });
  });

  it("names a single press that goes", async () => {
    await expect(
      open({ kind: "remove", proposed: {}, target_event_ids: ["out"] }, shift),
    ).resolves.toMatchObject({
      was: "17:00",
      removes: "Dit verdwijnt op maandag 7 december: Gestopt met werken om 17:00.",
    });
  });

  it("shows a stop given three days late on the day of its shift", async () => {
    const late = { ...event("out", "clock_out", "07:05") };
    late["occurred_at"] = "2026-12-10T07:05:00+00:00";
    await expect(
      open(
        {
          proposed: {
            events: [
              { target_event_id: "out", occurred_at: "2026-12-07T16:00:00+00:00" },
            ],
          },
        },
        [event("in", "clock_in", "07:00"), late],
      ),
    ).resolves.toMatchObject({
      dayKey: "2026-12-07",
      was: "08:05 (do 10 dec)",
      wordt: "17:00",
      removes: null,
      resultingShiftLabel: "08:00–17:00",
    });
  });

  it("names the site only for a person with more than one", async () => {
    const sites = [
      { id: "gent", organization_id: "org", name: "Gent" },
      { id: "aalst", organization_id: "org", name: "Aalst" },
    ];
    const works = (site_id: string) => ({
      organization_id: "org",
      employee_id: "anna",
      site_id,
    });
    const row = {
      kind: "add",
      target_event_ids: [],
      proposed: {
        events: [
          {
            type: "clock_in",
            occurred_at: "2026-12-07T07:00:00+00:00",
            site_id: "gent",
          },
        ],
      },
    };
    await expect(
      open(row, [], { sites, site_assignments: [works("gent"), works("aalst")] }),
    ).resolves.toMatchObject({ siteName: "Gent" });
    await expect(
      open(row, [], { sites, site_assignments: [works("gent")] }),
    ).resolves.toMatchObject({ siteName: null });
  });
});

describe("loadRequests for the people of a large site", () => {
  it("asks in groups and keeps one order and one limit", async () => {
    const people = Array.from({ length: 150 }, (_, at) => `p${at}`);
    // The second group holds the oldest questions.
    const rows = people.map((person, at) =>
      request({
        id: `q${at}`,
        employee_id: person,
        kind: "add",
        status: "pending",
        target_event_ids: [],
        proposed: {},
        created_at: new Date(Date.UTC(2026, 11, 1, 0, 150 - at)).toISOString(),
        decided_at: null,
        decided_by: null,
      }),
    );
    const { client, inSizes } = fakeSupabase({ correction_requests: rows });
    const models = await loadRequests(client, "org", "pending", {
      employeeIds: people,
      limit: 60,
    });
    expect(models.map((model) => model.id)).toEqual(
      Array.from({ length: 60 }, (_, at) => `q${149 - at}`),
    );
    expect(Math.max(...inSizes.map((call) => call.size))).toBe(100);
  });
});
