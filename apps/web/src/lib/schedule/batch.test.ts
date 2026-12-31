import { describe, expect, it } from "vitest";

import type { CloxaClient } from "@cloxa/db";

import { loadSchedules } from "./batch";

const ORG = "10000000-0000-4000-8000-000000000001";
const person = (at: number) =>
  `40000000-0000-4000-8000-${String(at).padStart(12, "0")}`;
const people = (count: number) => Array.from({ length: count }, (_, at) => person(at));

/**
 * rpc_schedules_for behind PostgREST: `perPerson` rows for everyone asked for,
 * ranged by the caller and never more than 1000 per response.
 */
function fakeClient(perPerson: number) {
  const calls: number[] = [];
  let running = 0;
  let peak = 0;
  const client = {
    rpc: (_fn: string, args: { p_employee_ids: string[] }) => {
      calls.push(args.p_employee_ids.length);
      const rows = args.p_employee_ids.flatMap((id) =>
        Array.from({ length: perPerson }, (_, at) => ({
          employee_id: id,
          day: "2026-11-02",
          start_at: `start-${at}`,
          end_at: `end-${at}`,
        })),
      );
      const builder = {
        order: () => builder,
        async range(from: number, to: number) {
          running += 1;
          peak = Math.max(peak, running);
          await new Promise((resolve) => setTimeout(resolve, 1));
          running -= 1;
          return { data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null };
        },
      };
      return builder;
    },
  } as unknown as CloxaClient;
  return { client, calls, peak: () => peak };
}

const load = (client: CloxaClient, ids: string[], from: string, to: string) =>
  loadSchedules(client, { organizationId: ORG, employeeIds: ids, from, to });

describe("loadSchedules", () => {
  it("asks for fewer people per call the longer the period, a few calls at a time", async () => {
    // 62 days of two blocks: 8 people fill one page.
    const { client, calls, peak } = fakeClient(124);
    const plans = await load(client, people(100), "2026-10-01", "2026-12-01");
    expect(calls).toEqual([...Array.from({ length: 12 }, () => 8), 4]);
    expect(peak()).toBe(4);
    expect(plans.size).toBe(100);
    expect([...plans.values()].every((rows) => rows.length === 124)).toBe(true);
  });

  it("never asks for more people than the database takes", async () => {
    const { client, calls } = fakeClient(1);
    await load(client, people(1200), "2026-11-02", "2026-11-02");
    expect(calls).toEqual([500, 500, 200]);
  });

  it("loses nothing when a plan is longer than one page", async () => {
    // Four blocks a day: twice what the group size counts on.
    const { client } = fakeClient(120);
    const plans = await load(client, people(30), "2026-11-01", "2026-11-30");
    expect([...plans.values()].every((rows) => rows.length === 120)).toBe(true);
  });

  it("has an entry for everyone, and makes no call for nobody", async () => {
    const { client, calls } = fakeClient(0);
    const ids = [person(1), person(1), person(2)];
    const plans = await load(client, ids, "2026-11-02", "2026-11-08");
    expect([...plans]).toEqual([
      [person(1), []],
      [person(2), []],
    ]);
    await expect(load(client, [], "2026-11-02", "2026-11-08")).resolves.toEqual(
      new Map(),
    );
    expect(calls).toEqual([2]);
  });
});
