import { readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { migrationPlan, missingJobs } from "./migrate-lib.ts";

const FILES = [
  ".gitkeep",
  "20260102000000_b.sql",
  "20260101000000_a.sql",
  "20260103000000_c.sql",
];
const missing = (applied: string[]) => {
  const plan = migrationPlan(FILES, applied);
  return plan.ok ? plan.missing.map(({ title }) => title) : plan.message;
};

describe("migrationPlan", () => {
  it("does everything in order on an empty database, then only what is new", () => {
    expect(missing([])).toEqual(["a", "b", "c"]);
    expect(missing(["20260101000000", "20260102000000"])).toEqual(["c"]);
    expect(missing(["20260101000000", "20260102000000", "20260103000000"])).toEqual([]);
  });

  it("stops when one was skipped", () => {
    expect(missing(["20260101000000", "20260103000000"])).toContain("_b.sql is older");
  });

  it("does nothing on a database of a newer release", () => {
    expect(
      missing(["20260101000000", "20260102000000", "20260103000000", "20270101000000"]),
    ).toEqual([]);
  });

  it("reads the real folder of this repository", () => {
    const folder = new URL("../../../supabase/migrations/", import.meta.url);
    const plan = migrationPlan(readdirSync(folder), []);
    expect(plan.ok && plan.missing.length).toBeGreaterThan(40);
  });

  it("refuses a file that is no migration and a number used twice", () => {
    expect(migrationPlan(["notes.sql"], []).ok).toBe(false);
    expect(migrationPlan(["20260101000000_a.sql", "20260101000000_z.sql"], []).ok).toBe(
      false,
    );
  });
});

describe("missingJobs", () => {
  it("names the jobs the database misses, and nothing about another error", () => {
    expect(
      missingJobs(new Error("jobs_missing: cloxa-integrity, cloxa-retention")),
    ).toContain("cloxa-integrity, cloxa-retention");
    expect(missingJobs(new Error("password authentication failed"))).toBeNull();
    expect(missingJobs("jobs_missing: x")).toBeNull();
  });
});
