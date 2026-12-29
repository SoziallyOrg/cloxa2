import { describe, expect, it } from "vitest";

import type { ExportContent } from "./content";
import { shiftsToReview } from "./review";

const HOUR = 3_600_000;
const shift = (
  net: number | null,
  extra: { open?: boolean; edited?: boolean } = {},
) => ({
  open: false,
  edited: false,
  net_ms: net,
  ...extra,
});
const rows = (...shifts: ReturnType<typeof shift>[]) =>
  ({ rows: [{ shifts }] }) as unknown as Pick<ExportContent, "rows">;

describe("shiftsToReview", () => {
  it("counts a missing stop and a long shift nobody corrected", () => {
    expect(
      shiftsToReview(
        rows(shift(8 * HOUR), shift(71 * HOUR), shift(null, { open: true })),
      ),
    ).toBe(2);
  });

  it("leaves out normal and corrected shifts", () => {
    expect(
      shiftsToReview(rows(shift(12 * HOUR), shift(13 * HOUR, { edited: true }))),
    ).toBe(0);
  });
});
