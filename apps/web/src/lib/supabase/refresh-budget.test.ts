import { describe, expect, it } from "vitest";

import { createRefreshBudget, MAX_DOUBTFUL, MAX_REFRESHES } from "./refresh-budget";

const A = "192.0.2.1";
const B = "192.0.2.2";

describe("createRefreshBudget", () => {
  it("never holds up a team whose refreshes succeed, also without provable tokens", () => {
    const budget = createRefreshBudget(() => 0);
    for (let person = 0; person < 200; person += 1) {
      const settle = budget.take(A, false);
      expect(settle).not.toBeNull();
      settle?.("renewed");
    }
  });

  it("stops an address after too many refused ones, until the window ends", () => {
    let now = 0;
    const budget = createRefreshBudget(() => now);
    for (let n = 0; n < MAX_DOUBTFUL; n += 1) budget.take(A, false)?.("over");
    expect(budget.take(A, false)).toBeNull();
    expect(budget.take(A, true)).not.toBeNull();
    expect(budget.take(B, false)).not.toBeNull();
    now = 5 * 60_000;
    expect(budget.take(A, false)).not.toBeNull();
  });

  it("counts calls that are still on their way", () => {
    const budget = createRefreshBudget(() => 0);
    for (let n = 0; n < MAX_DOUBTFUL; n += 1) budget.take(A, false);
    expect(budget.take(A, false)).toBeNull();
  });

  it("does not make an outage last longer", () => {
    const budget = createRefreshBudget(() => 0);
    for (let n = 0; n < MAX_REFRESHES * 2; n += 1)
      budget.take(A, false)?.("unanswered");
    expect(budget.take(A, false)).not.toBeNull();
  });

  it("has a ceiling for one address, whatever the answers", () => {
    const budget = createRefreshBudget(() => 0);
    for (let n = 0; n < MAX_REFRESHES; n += 1) budget.take(A, true)?.("renewed");
    expect(budget.take(A, true)).toBeNull();
  });

  it("remembers a bounded number of addresses", () => {
    const budget = createRefreshBudget(() => 0, 2);
    for (let n = 0; n < MAX_DOUBTFUL; n += 1) budget.take(A, false)?.("over");
    budget.take(B, false);
    expect(budget.take(A, false)).toBeNull();
    // A third address: the oldest one makes room.
    budget.take("192.0.2.3", false);
    expect(budget.take(A, false)).not.toBeNull();
  });
});
