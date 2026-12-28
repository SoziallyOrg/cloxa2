import { deriveShifts, effectiveEvents, type ClockEvent } from "@cloxa/domain";
import { describe, expect, it, vi } from "vitest";

import { openAtEnd, readToStop } from "./read-to-stop";

interface Row {
  id: string;
  type: ClockEvent["type"];
  occurred_at: string;
  supersedes?: string;
}

const row = (
  id: string,
  type: Row["type"],
  occurred_at: string,
  supersedes?: string,
): Row => ({ id, type, occurred_at, ...(supersedes ? { supersedes } : {}) });

const toEvent = (entry: Row): ClockEvent => ({
  id: entry.id,
  type: entry.type,
  occurredAt: Date.parse(entry.occurred_at),
  employeeId: "e1",
  siteId: "s1",
  source: "app",
  ...(entry.supersedes ? { supersedesEventId: entry.supersedes } : {}),
});

const pages = (rows: readonly Row[]) =>
  vi.fn((offset: number, size: number) =>
    Promise.resolve(rows.slice(offset, offset + size)),
  );

const WEEK_END = Date.parse("2026-12-20T23:00:00Z");
const SUNDAY = [row("in", "clock_in", "2026-12-20T21:00:00Z")];

describe("openAtEnd", () => {
  it("finds the open shift of the period, not one that began after it", () => {
    const events = SUNDAY.map(toEvent);
    expect(openAtEnd(events, WEEK_END)).toBe(Date.parse("2026-12-20T21:00:00Z"));
    expect(openAtEnd(events, Date.parse("2026-12-20T20:00:00Z"))).toBeNull();
  });

  it("is null when the last shift is closed", () => {
    const closed = [...SUNDAY, row("out", "clock_out", "2026-12-21T05:00:00Z")];
    expect(openAtEnd(closed.map(toEvent), WEEK_END)).toBeNull();
  });
});

describe("readToStop", () => {
  const read = (fetchAfter: ReturnType<typeof pages>) =>
    readToStop(
      SUNDAY.map(toEvent),
      Date.parse(SUNDAY[0]!.occurred_at),
      toEvent,
      fetchAfter,
    );

  it("closes a shift that stopped three days later, and brings no later shifts", async () => {
    const later = await read(
      pages([
        row("out", "clock_out", "2026-12-23T07:00:00Z"),
        row("in2", "clock_in", "2026-12-23T08:00:00Z"),
      ]),
    );
    expect(later.map((entry) => entry.id)).toEqual(["out"]);
    const [shift] = deriveShifts(effectiveEvents([...SUNDAY, ...later].map(toEvent)));
    expect(shift?.end).toBe(Date.parse("2026-12-23T07:00:00Z"));
  });

  it("takes the corrected stop, not the one it replaced", async () => {
    const later = await read(
      pages([
        row("new", "clock_out", "2026-12-22T05:00:00Z", "old"),
        row("old", "clock_out", "2026-12-23T07:00:00Z"),
      ]),
    );
    expect(later.map((entry) => entry.id)).toEqual(["new"]);
  });

  it("stops asking when there is nothing more: the shift really is open", async () => {
    const fetchAfter = pages([]);
    expect(await read(fetchAfter)).toEqual([]);
    expect(fetchAfter).toHaveBeenCalledTimes(1);
  });
});
