import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import {
  findOpenShiftRows,
  loadBoardEventRows,
  openShiftRows,
  startsMidShift,
  type BoardEventRow,
} from "./board-events";

let counter = 0;
function row(type: string, occurredAt: string): BoardEventRow {
  counter += 1;
  return {
    id: `e${counter}`,
    type,
    occurred_at: occurredAt,
    employee_id: "emp",
    site_id: "site",
    source: "app",
    supersedes_event_id: null,
    correction_id: null,
    offline: false,
  };
}

describe("openShiftRows", () => {
  it("returns the events of a shift left open", () => {
    const rows = [
      row("clock_in", "2026-11-23T08:00:00Z"),
      row("clock_out", "2026-11-23T16:00:00Z"),
      row("clock_in", "2026-11-27T08:00:00Z"),
      row("break_start", "2026-11-27T12:00:00Z"),
    ];
    expect(openShiftRows(rows).map((r) => r.type)).toEqual(["clock_in", "break_start"]);
  });

  it("returns nothing when the last shift is closed", () => {
    const rows = [
      row("clock_in", "2026-11-23T08:00:00Z"),
      row("clock_out", "2026-11-23T16:00:00Z"),
    ];
    expect(openShiftRows(rows)).toEqual([]);
  });
});

describe("startsMidShift", () => {
  it("is true without events or when the first one is not a clock-in", () => {
    expect(startsMidShift([])).toBe(true);
    expect(startsMidShift([row("clock_out", "2026-11-30T08:00:00Z")])).toBe(true);
  });

  it("is false when history starts with a clock-in", () => {
    expect(startsMidShift([row("clock_in", "2026-11-30T08:00:00Z")])).toBe(false);
  });
});

describe("findOpenShiftRows", () => {
  function history(breaks: number): BoardEventRow[] {
    const rows = [row("clock_in", "2026-11-20T06:00:00Z")];
    for (let i = 0; i < breaks; i += 1) {
      const start = Date.parse("2026-11-20T07:00:00Z") + i * 120_000;
      rows.push(row("break_start", new Date(start).toISOString()));
      rows.push(row("break_end", new Date(start + 60_000).toISOString()));
    }
    return rows;
  }
  const serve = (all: BoardEventRow[]) => async (offset: number, size: number) =>
    all.toReversed().slice(offset, offset + size);

  it("finds the clock-in behind more than 40 break events", async () => {
    const all = history(60);
    const rows = await findOpenShiftRows(serve(all));
    expect(rows).toHaveLength(all.length);
    expect(rows[0]?.type).toBe("clock_in");
  });

  it("keeps what it has after the upper bound", async () => {
    const rows = await findOpenShiftRows(serve(history(300)));
    expect(rows).toHaveLength(400);
    expect(rows[0]?.type).not.toBe("clock_in");
  });

  it("returns nothing when the person is not clocked in", async () => {
    const all = [...history(2), row("clock_out", "2026-11-20T17:00:00Z")];
    expect(await findOpenShiftRows(serve(all))).toEqual([]);
  });
});

describe("loadBoardEventRows", () => {
  /** A query builder that records every call and answers with `rows`. */
  function fakeSupabase(rows: BoardEventRow[]) {
    const calls: { op: string; args: unknown[] }[] = [];
    const builder: Record<string, unknown> = {};
    for (const op of ["select", "eq", "in", "gte", "lt", "order"]) {
      builder[op] = (...args: unknown[]) => {
        calls.push({ op, args });
        return builder;
      };
    }
    builder.range = (from: number) => {
      calls.push({ op: "range", args: [from] });
      // The window query comes first; the older-history lookups return nothing.
      const isWindow = !calls.some(
        (c) =>
          c.op === "lt" &&
          c.args[0] === "occurred_at" &&
          c.args[1] === "2026-12-07T00:00:00.000Z",
      );
      return Promise.resolve({ data: isWindow ? rows : [], error: null });
    };
    return {
      calls,
      client: { from: () => builder } as unknown as Parameters<
        typeof loadBoardEventRows
      >[0],
    };
  }

  const since = Date.parse("2026-12-07T00:00:00Z");
  const until = Date.parse("2026-12-14T00:00:00Z");

  it("ends the window at `until` when given", async () => {
    const { calls, client } = fakeSupabase([row("clock_in", "2026-12-08T08:00:00Z")]);
    await loadBoardEventRows(client, "org", ["emp"], since, until);
    expect(calls.filter((c) => c.op === "lt")).toContainEqual({
      op: "lt",
      args: ["occurred_at", "2026-12-14T00:00:00.000Z"],
    });
  });

  it("has no upper bound without `until`", async () => {
    const { calls, client } = fakeSupabase([row("clock_in", "2026-12-08T08:00:00Z")]);
    await loadBoardEventRows(client, "org", ["emp"], since);
    expect(calls.filter((c) => c.op === "lt")).toEqual([]);
  });

  it("skips that lookup when asked", async () => {
    const { calls, client } = fakeSupabase([row("clock_out", "2026-12-08T08:00:00Z")]);
    await loadBoardEventRows(client, "org", ["emp"], since, until, {
      openShiftLookup: false,
    });
    expect(calls.filter((c) => c.op === "lt")).toHaveLength(1);
  });

  it("still looks for a shift left open before the window", async () => {
    // Opens mid-shift (a clock-out first): the earlier history is read.
    const { calls, client } = fakeSupabase([row("clock_out", "2026-12-08T08:00:00Z")]);
    await loadBoardEventRows(client, "org", ["emp"], since, until);
    expect(calls).toContainEqual({
      op: "lt",
      args: ["occurred_at", "2026-12-07T00:00:00.000Z"],
    });
  });
});
