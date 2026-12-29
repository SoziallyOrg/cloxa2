import { describe, expect, it } from "vitest";

import {
  exportContentV2Schema,
  type ExportContentV2,
  type ExportCorrection,
} from "./content";
import { serializeCorrectionsCsv, serializeExportCsv } from "./csv";

const SITE = "20000000-0000-4000-8000-0000000000a1";
const EMPLOYEE = "40000000-0000-4000-8000-000000000001";
const CORRECTION = "c0000000-0000-4000-8000-000000000001";
const OTHER = "c0000000-0000-4000-8000-000000000002";
const OLD_EVENT = "e1000000-0000-4000-8000-000000000001";
const NEW_EVENT = "e1000000-0000-4000-8000-000000000002";

const event = (
  id: string | null,
  type: "clock_out" | "void",
  utc: string,
  local: string,
) => ({
  id,
  type,
  occurred_utc: utc,
  occurred_local: local,
  site_id: SITE,
  site_name: "Gent",
});

function correction(overrides: Partial<ExportCorrection> = {}): ExportCorrection {
  return {
    id: CORRECTION,
    employee_id: EMPLOYEE,
    employee_code: "A-1",
    employee_name: "Ann Peeters",
    kind: "adjust",
    origin: "manager",
    requested_utc: "2026-09-04T07:00:00.000Z",
    requested_local: "2026-09-04T09:00:00+02:00",
    requested_by: { name: "Olivia Eigenaar", role: "owner" },
    reason: "Vergeten uit te klokken",
    decision: "approved",
    decided_utc: "2026-09-04T07:00:00.000Z",
    decided_local: "2026-09-04T09:00:00+02:00",
    decided_by: { name: "Olivia Eigenaar", role: "owner" },
    decision_note: null,
    changes: [
      {
        original: event(
          OLD_EVENT,
          "clock_out",
          "2026-09-03T14:00:00.000Z",
          "2026-09-03T16:00:00+02:00",
        ),
        new: event(
          NEW_EVENT,
          "clock_out",
          "2026-09-03T15:00:00.000Z",
          "2026-09-03T17:00:00+02:00",
        ),
      },
    ],
    ...overrides,
  };
}

function content(corrections: ExportCorrection[]): ExportContentV2 {
  return {
    format_version: "cloxa.export.v2",
    organization_id: "10000000-0000-4000-8000-000000000001",
    created_by: "00000000-0000-4000-8000-000000000001",
    generated_at: "2026-10-01T08:00:00.000Z",
    period: { from: "2026-09-01", to: "2026-09-05", timezone: "Europe/Brussels" },
    site_ids: null,
    rows: [
      {
        day: "2026-09-03",
        employee_id: EMPLOYEE,
        employee_code: "A-1",
        employee_name: "Ann Peeters",
        shifts: [
          {
            site_id: SITE,
            site_name: "Gent",
            start_utc: "2026-09-03T06:00:00.000Z",
            end_utc: "2026-09-03T15:00:00.000Z",
            start_local: "2026-09-03T08:00:00+02:00",
            end_local: "2026-09-03T17:00:00+02:00",
            break_ms: 0,
            gross_ms: 9 * 3600_000,
            net_ms: 9 * 3600_000,
            edited: true,
            open: false,
            overnight: false,
            correction_ids: [CORRECTION, OTHER],
          },
        ],
        planned_ms: 0,
        worked_net_ms: 9 * 3600_000,
        deviation_ms: 9 * 3600_000,
        edited: true,
      },
    ],
    corrections,
  };
}

const lines = (csv: string) => csv.slice(1).split("\r\n");

describe("serializeCorrectionsCsv", () => {
  it("starts with a BOM, uses ; and CRLF, and writes one line per changed event", () => {
    const csv = serializeCorrectionsCsv(
      content([
        correction({
          changes: [
            {
              original: event(
                OLD_EVENT,
                "clock_out",
                "2026-09-03T14:00:00.000Z",
                "2026-09-03T16:00:00+02:00",
              ),
              new: event(
                NEW_EVENT,
                "clock_out",
                "2026-09-03T15:00:00.000Z",
                "2026-09-03T17:00:00+02:00",
              ),
            },
            {
              original: event(
                OTHER,
                "clock_out",
                "2026-09-03T10:00:00.000Z",
                "2026-09-03T12:00:00+02:00",
              ),
              new: null,
            },
          ],
        }),
      ]),
    );
    expect(csv.startsWith("﻿")).toBe(true);
    const rows = lines(csv);
    expect(rows).toHaveLength(4); // header, two changes, trailing empty after the last CRLF
    expect(rows[3]).toBe("");
    expect(rows[0]?.split(";")).toHaveLength(26);
    for (const row of rows.slice(1, 3)) expect(row.split(";")).toHaveLength(26);

    const first = rows[1]?.split(";") ?? [];
    expect(first.slice(0, 16)).toEqual([
      CORRECTION,
      "A-1",
      "Ann Peeters",
      "Aanpassen",
      "Leidinggevende",
      "2026-09-04 09:00",
      "2026-09-04T07:00:00.000Z",
      "Olivia Eigenaar",
      "Eigenaar",
      "Vergeten uit te klokken",
      "Goedgekeurd",
      "2026-09-04 09:00",
      "2026-09-04T07:00:00.000Z",
      "Olivia Eigenaar",
      "Eigenaar",
      "",
    ]);
    expect(first.slice(16)).toEqual([
      OLD_EVENT,
      "Stop werk",
      "2026-09-03 16:00",
      "2026-09-03T14:00:00.000Z",
      "Gent",
      NEW_EVENT,
      "Stop werk",
      "2026-09-03 17:00",
      "2026-09-03T15:00:00.000Z",
      "Gent",
    ]);
    // The correction's own cells repeat; a missing new side is empty.
    const second = rows[2]?.split(";") ?? [];
    expect(second.slice(0, 16)).toEqual(first.slice(0, 16));
    expect(second.slice(21)).toEqual(["", "", "", "", ""]);
  });

  it("guards every free-text cell against spreadsheet formulas and quotes separators", () => {
    const csv = serializeCorrectionsCsv(
      content([
        correction({
          employee_name: '=HYPERLINK("http://x")',
          employee_code: "+1",
          reason: '-2+3; "quoted"\nnext line',
          decision_note: "@SUM(A1)",
          requested_by: { name: "\t=cmd", role: "manager" },
          decided_by: { name: "​=x", role: null },
        }),
      ]),
    );
    expect(csv).toContain(`;"'=HYPERLINK(""http://x"")";`);
    expect(csv).toContain(";'+1;");
    expect(csv).toContain(`"'-2+3; ""quoted""\nnext line"`);
    expect(csv).toContain(";'@SUM(A1);");
    expect(csv).toContain(";'\t=cmd;");
    expect(csv).toContain(";'​=x;");
  });

  it("writes a correction without changes as one line, and nothing for an empty history", () => {
    expect(
      lines(serializeCorrectionsCsv(content([correction({ changes: [] })]))),
    ).toHaveLength(3);
    expect(lines(serializeCorrectionsCsv(content([])))).toHaveLength(2);
  });

  it("names the void event of a removal", () => {
    const csv = serializeCorrectionsCsv(
      content([
        correction({
          kind: "remove",
          changes: [
            {
              original: event(
                OLD_EVENT,
                "clock_out",
                "2026-09-03T14:00:00.000Z",
                "2026-09-03T16:00:00+02:00",
              ),
              new: event(
                NEW_EVENT,
                "void",
                "2026-09-03T14:00:00.000Z",
                "2026-09-03T16:00:00+02:00",
              ),
            },
          ],
        }),
      ]),
    );
    expect(csv).toContain(";Verwijderen;");
    expect(csv).toContain(";Verwijderd;");
  });
});

describe("serializeExportCsv, v2", () => {
  it("adds one last column with the correction ids of the shift", () => {
    const csv = serializeExportCsv(content([correction()]));
    const [header, first] = lines(csv);
    expect(header?.endsWith(";Nog bezig;Correcties (id)")).toBe(true);
    expect(first?.endsWith(`;nee;${CORRECTION}, ${OTHER}`)).toBe(true);
  });

  it("leaves the planned and deviation cells empty when the plan is not comparable", () => {
    const base = content([correction()]);
    const [row] = base.rows;
    if (row === undefined) throw new Error("fixture row");
    const csv = serializeExportCsv({
      ...base,
      site_ids: [SITE],
      rows: [{ ...row, planned_ms: null, deviation_ms: null }],
    });
    const cells = lines(csv)[1]?.split(";") ?? [];
    // Net minutes and hours stay; planned and deviation (minutes, hours) are empty.
    expect(cells.slice(10, 16)).toEqual(["540", "9,00", "", "", "", ""]);

    const compared = lines(serializeExportCsv(base))[1]?.split(";") ?? [];
    expect(compared.slice(10, 16)).toEqual(["540", "9,00", "0", "0,00", "540", "9,00"]);
  });
});

describe("an open shift in an export (ADR 020)", () => {
  type Shift = ExportContentV2["rows"][number]["shifts"][number];
  const open = (shift: Partial<Shift>, deviation: number | null): ExportContentV2 => {
    const base = content([]);
    const [row] = base.rows;
    return {
      ...base,
      rows: [
        {
          ...row!,
          worked_net_ms: 0,
          deviation_ms: deviation,
          shifts: [
            {
              ...row!.shifts[0]!,
              end_utc: null,
              end_local: null,
              open: true,
              correction_ids: [],
              ...shift,
            },
          ],
        },
      ],
    };
  };
  const cells = (value: ExportContentV2) =>
    lines(serializeExportCsv(value))[1]!.split(";").slice(8, 18);

  it("leaves its minutes, hours and the deviation of the day empty, and says it is open", () => {
    const value = open({ break_ms: null, gross_ms: null, net_ms: null }, null);
    expect(exportContentV2Schema.safeParse(value).success).toBe(true);
    // break, gross, net, net hours, planned (2), deviation (2), edited, open
    expect(cells(value)).toEqual(["", "", "", "", "0", "0,00", "", "", "ja", "ja"]);
  });

  it("still reads and renders an export stored before, to the millisecond", () => {
    const value = open({ break_ms: 0, gross_ms: 14_430_500, net_ms: 14_430_500 }, 1);
    expect(exportContentV2Schema.safeParse(value).success).toBe(true);
    expect(cells(value).slice(0, 4)).toEqual(["0", "241", "241", "4,02"]);
  });

  it("refuses empty durations on a finished shift, or only some of them", () => {
    const none = { break_ms: null, gross_ms: null, net_ms: null };
    expect(
      exportContentV2Schema.safeParse(open({ ...none, open: false }, 1)).success,
    ).toBe(false);
    expect(exportContentV2Schema.safeParse(open({ net_ms: null }, 1)).success).toBe(
      false,
    );
  });
});
