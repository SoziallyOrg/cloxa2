import { describe, expect, it } from "vitest";

import { exportCorrectionSchema } from "./content";
import {
  buildCorrections,
  rawCorrectionsSchema,
  type RawCorrection,
} from "./corrections";

const SITE_A = "20000000-0000-4000-8000-0000000000a1";
const SITE_B = "20000000-0000-4000-8000-0000000000a2";
const ANN = "40000000-0000-4000-8000-000000000001";
const BOB = "40000000-0000-4000-8000-000000000002";
const OWNER_NAME = "Olivia Eigenaar";

const siteNames = new Map([
  [SITE_A, "Gent"],
  [SITE_B, "Brugge"],
]);
const employees = new Map([
  [ANN, { code: "A-1", name: "Ann Peeters" }],
  [BOB, { code: null, name: "Bob Janssens" }],
]);

let counter = 0;
const uuid = () => `e0000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

function raw(overrides: Partial<RawCorrection> = {}): RawCorrection {
  return {
    id: uuid(),
    employee_id: ANN,
    kind: "adjust",
    origin: "employee",
    status: "approved",
    requested_at: "2026-09-02T07:00:00.000Z",
    requested_by: { name: "Ann Peeters", role: "employee" },
    reason: "Later vertrokken",
    decided_at: "2026-09-02T08:00:00.000Z",
    decided_by: { name: OWNER_NAME, role: "owner" },
    decision_note: null,
    originals: [],
    results: [],
    proposed: [],
    ...overrides,
  };
}

describe("buildCorrections", () => {
  it("pairs an approved adjust with the event that replaced it", () => {
    const original = uuid();
    const replacement = uuid();
    const [correction] = buildCorrections(
      [
        raw({
          originals: [
            {
              id: original,
              type: "clock_out",
              occurred_at: "2026-09-01T14:00:00.000Z",
              site_id: SITE_A,
            },
          ],
          results: [
            {
              id: replacement,
              type: "clock_out",
              occurred_at: "2026-09-01T15:00:00.000Z",
              site_id: SITE_A,
              supersedes_event_id: original,
            },
          ],
          proposed: [
            {
              target_event_id: original,
              type: null,
              site_id: null,
              occurred_at: "2026-09-01T15:00:00.000Z",
            },
          ],
        }),
      ],
      employees,
      siteNames,
    );
    expect(exportCorrectionSchema.parse(correction)).toEqual(correction);
    expect(correction).toMatchObject({
      employee_code: "A-1",
      employee_name: "Ann Peeters",
      kind: "adjust",
      origin: "employee",
      decision: "approved",
      requested_utc: "2026-09-02T07:00:00.000Z",
      requested_local: "2026-09-02T09:00:00+02:00",
      decided_local: "2026-09-02T10:00:00+02:00",
      requested_by: { name: "Ann Peeters", role: "employee" },
      decided_by: { name: OWNER_NAME, role: "owner" },
      reason: "Later vertrokken",
    });
    expect(correction?.changes).toEqual([
      {
        original: {
          id: original,
          type: "clock_out",
          occurred_utc: "2026-09-01T14:00:00.000Z",
          occurred_local: "2026-09-01T16:00:00+02:00",
          site_id: SITE_A,
          site_name: "Gent",
        },
        new: {
          id: replacement,
          type: "clock_out",
          occurred_utc: "2026-09-01T15:00:00.000Z",
          occurred_local: "2026-09-01T17:00:00+02:00",
          site_id: SITE_A,
          site_name: "Gent",
        },
      },
    ]);
  });

  it("shows what a rejected adjust asked for, without an id", () => {
    const original = uuid();
    const [correction] = buildCorrections(
      [
        raw({
          status: "rejected",
          decision_note: "Klopt niet met de kiosk",
          originals: [
            {
              id: original,
              type: "clock_in",
              occurred_at: "2026-09-01T06:00:00.000Z",
              site_id: SITE_B,
            },
          ],
          proposed: [
            {
              target_event_id: original,
              type: null,
              site_id: null,
              occurred_at: "2026-09-01T05:00:00.000Z",
            },
          ],
        }),
      ],
      employees,
      siteNames,
    );
    expect(correction?.decision).toBe("rejected");
    expect(correction?.decision_note).toBe("Klopt niet met de kiosk");
    expect(correction?.changes).toEqual([
      {
        original: expect.objectContaining({ id: original, site_name: "Brugge" }),
        new: {
          id: null,
          type: "clock_in",
          occurred_utc: "2026-09-01T05:00:00.000Z",
          occurred_local: "2026-09-01T07:00:00+02:00",
          site_id: SITE_B,
          site_name: "Brugge",
        },
      },
    ]);
  });

  it("an approved remove ends in a void event; a rejected remove has no new side", () => {
    const target = uuid();
    const voided = uuid();
    const originals = [
      {
        id: target,
        type: "break_start" as const,
        occurred_at: "2026-09-01T10:00:00.000Z",
        site_id: SITE_A,
      },
    ];
    const [approved, rejected] = buildCorrections(
      [
        raw({
          kind: "remove",
          originals,
          results: [
            {
              id: voided,
              type: "void",
              occurred_at: "2026-09-01T10:00:00.000Z",
              site_id: SITE_A,
              supersedes_event_id: target,
            },
          ],
        }),
        raw({
          kind: "remove",
          status: "rejected",
          requested_at: "2026-09-03T07:00:00.000Z",
          originals,
        }),
      ],
      employees,
      siteNames,
    );
    expect(approved?.changes[0]?.new).toMatchObject({ id: voided, type: "void" });
    expect(rejected?.changes).toEqual([
      { original: expect.objectContaining({ id: target }), new: null },
    ]);
  });

  it("an add has no original; approved it lists the stored events, rejected the proposed ones", () => {
    const first = uuid();
    const second = uuid();
    const proposed = [
      {
        target_event_id: null,
        type: "clock_out" as const,
        site_id: SITE_A,
        occurred_at: "2026-09-01T14:00:00.000Z",
      },
      {
        target_event_id: null,
        type: "clock_in" as const,
        site_id: SITE_A,
        occurred_at: "2026-09-01T06:00:00.000Z",
      },
    ];
    const [approved, rejected] = buildCorrections(
      [
        raw({
          kind: "add",
          origin: "manager",
          results: [
            {
              id: second,
              type: "clock_out",
              occurred_at: "2026-09-01T14:00:00.000Z",
              site_id: SITE_A,
              supersedes_event_id: null,
            },
            {
              id: first,
              type: "clock_in",
              occurred_at: "2026-09-01T06:00:00.000Z",
              site_id: SITE_A,
              supersedes_event_id: null,
            },
          ],
          proposed,
        }),
        raw({
          kind: "add",
          status: "rejected",
          requested_at: "2026-09-03T07:00:00.000Z",
          proposed,
        }),
      ],
      employees,
      siteNames,
    );
    // Changes run in time order, whatever order the database gave.
    expect(
      approved?.changes.map((change) => [change.original, change.new?.id]),
    ).toEqual([
      [null, first],
      [null, second],
    ]);
    expect(
      rejected?.changes.map((change) => [change.original, change.new?.id]),
    ).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(rejected?.changes.map((change) => change.new?.type)).toEqual([
      "clock_in",
      "clock_out",
    ]);
  });

  it("names the employee as requester when their login is gone, and keeps a manager's name", () => {
    const [gone, manager] = buildCorrections(
      [
        raw({ requested_by: { name: null, role: null }, reason: null }),
        raw({
          origin: "manager",
          requested_at: "2026-09-03T07:00:00.000Z",
          requested_by: { name: OWNER_NAME, role: "manager" },
        }),
      ],
      employees,
      siteNames,
    );
    expect(gone?.requested_by).toEqual({ name: "Ann Peeters", role: "employee" });
    expect(gone?.reason).toBeNull();
    expect(manager?.requested_by).toEqual({ name: OWNER_NAME, role: "manager" });
    // A decider without an account stays unnamed: nothing is invented.
    const [unnamed] = buildCorrections(
      [raw({ decided_by: { name: null, role: null } })],
      employees,
      siteNames,
    );
    expect(unnamed?.decided_by).toEqual({ name: null, role: null });
  });

  it("drops people who are not in the export and sorts by employee, request time and id", () => {
    const stranger = raw({ employee_id: "40000000-0000-4000-8000-0000000000ff" });
    const bobLate = raw({ employee_id: BOB, requested_at: "2026-09-04T07:00:00.000Z" });
    const annLate = raw({ requested_at: "2026-09-04T07:00:00.000Z" });
    const annEarly = raw({ requested_at: "2026-09-02T07:00:00.000Z" });
    const result = buildCorrections(
      [stranger, bobLate, annLate, annEarly],
      employees,
      siteNames,
    );
    expect(result.map((correction) => correction.id)).toEqual([
      annEarly.id,
      annLate.id,
      bobLate.id,
    ]);
  });

  it("is deterministic: the input order does not change the output", () => {
    const list = [
      raw({ requested_at: "2026-09-04T07:00:00.000Z" }),
      raw({ requested_at: "2026-09-02T07:00:00.000Z" }),
      raw({ employee_id: BOB }),
    ];
    expect(buildCorrections([...list].reverse(), employees, siteNames)).toEqual(
      buildCorrections(list, employees, siteNames),
    );
  });
});

describe("rawCorrectionsSchema", () => {
  it("accepts the database shape and refuses a status it never returns", () => {
    expect(rawCorrectionsSchema.parse([raw()])).toHaveLength(1);
    expect(() =>
      rawCorrectionsSchema.parse([{ ...raw(), status: "pending" }]),
    ).toThrow();
  });
});
