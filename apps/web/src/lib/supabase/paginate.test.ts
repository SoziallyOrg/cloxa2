import { describe, expect, it } from "vitest";

import { allPagesSince, PAGE_SIZE } from "./paginate";

interface Row {
  id: string;
  occurred_at: string;
}

const SINCE = "2026-09-01T00:00:00.000Z";

/** Answers one page as PostgREST would: `gte`, the `or` filter, order and limit. */
function serve(table: Row[], from: string, after: string): Row[] {
  const next = /^occurred_at\.gt\."([^"]+)",id\.gt\."([^"]+)"$/.exec(after);
  if (!next) expect(after).toBe(`occurred_at.gte."${from}"`);
  return table
    .filter((row) => row.occurred_at >= from)
    .filter((row) => !next || row.occurred_at > next[1]! || row.id > next[2]!)
    .sort((a, b) =>
      a.occurred_at === b.occurred_at
        ? a.id < b.id
          ? -1
          : 1
        : a.occurred_at < b.occurred_at
          ? -1
          : 1,
    )
    .slice(0, PAGE_SIZE);
}

/** `count` rows, `perInstant` of them at the same microsecond, ids not in time order. */
function rows(count: number, perInstant: number): Row[] {
  return Array.from({ length: count }, (_, at) => ({
    id: String((at * 7919) % count).padStart(8, "0"),
    occurred_at: `2026-09-02T00:00:00.${String(Math.floor(at / perInstant)).padStart(6, "0")}+00:00`,
  }));
}

function read(table: Row[], onPage: (page: Row[]) => void = () => undefined) {
  return allPagesSince<"occurred_at", Row>(
    "clock_events",
    "occurred_at",
    SINCE,
    (from, after) => {
      const data = serve(table, from, after);
      onPage(data);
      return Promise.resolve({ data, error: null });
    },
  );
}

describe("allPagesSince", () => {
  it("gives every row once, in order, when many share the instant of a page's last row", async () => {
    // Groups of 300 at one microsecond: no page of 1000 ends on a group's end.
    const table = rows(2500, 300);
    const given: number[] = [];
    const result = await read(table, (page) => given.push(page.length));
    expect(given).toEqual([1000, 1000, 500]);
    expect(result).toEqual(
      table.toSorted(
        (a, b) =>
          a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id),
      ),
    );
  });

  it("asks once more after a last page that is exactly full", async () => {
    const given: number[] = [];
    const result = await read(rows(PAGE_SIZE, 1), (page) => given.push(page.length));
    expect(given).toEqual([PAGE_SIZE, 0]);
    expect(result).toHaveLength(PAGE_SIZE);
  });

  it("does not repeat or skip a row when one arrives before the next page", async () => {
    const table = rows(1500, 1);
    let first = true;
    const result = await read(table, () => {
      if (first)
        table.push({ id: "99999999", occurred_at: "2026-09-01T12:00:00+00:00" });
      first = false;
    });
    expect(new Set(result.map((row) => row.id)).size).toBe(1500);
    expect(result).toHaveLength(1500);
  });

  it("names the read that failed", async () => {
    await expect(
      allPagesSince<"occurred_at", Row>("clock_events", "occurred_at", SINCE, () =>
        Promise.resolve({ data: null, error: { code: "57014" } }),
      ),
    ).rejects.toThrow("clock_events_unavailable:57014");
  });
});
