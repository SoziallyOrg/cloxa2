import { describe, expect, it } from "vitest";

import { nextFailureCount, retryDelayMs, RETRY_RESET_MS } from "./retry";

describe("retryDelayMs", () => {
  it("doubles from 5 seconds up to a minute", () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([
      5_000, 10_000, 20_000, 40_000, 60_000, 60_000,
    ]);
  });
});

describe("nextFailureCount", () => {
  it("counts failures in a row and starts over after a long quiet time", () => {
    expect(nextFailureCount({ failures: 2, at: 1_000 }, 2_000)).toBe(3);
    expect(nextFailureCount({ failures: 5, at: 0 }, RETRY_RESET_MS + 1)).toBe(0);
  });
});
