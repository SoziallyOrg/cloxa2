import { describe, expect, it } from "vitest";

import { DEMO_ORG } from "./demo-lib.ts";
import { demoCompanyRefusal } from "./ops.ts";

/** A client that answers the one question with these organizations, or an error. */
function fakeClient(
  names: readonly string[],
  error: { message: string } | null = null,
) {
  const query = {
    select: () => query,
    eq: (_column: string, name: string) => ({
      limit: () =>
        Promise.resolve({
          data: error ? null : names.filter((known) => known === name),
          error,
        }),
    }),
  };
  return { from: () => query } as unknown as Parameters<typeof demoCompanyRefusal>[0];
}

describe("demoCompanyRefusal", () => {
  it("refuses to activate a customer next to the demo company", async () => {
    await expect(demoCompanyRefusal(fakeClient([DEMO_ORG]))).resolves.toContain(
      "demobedrijf",
    );
    await expect(demoCompanyRefusal(fakeClient(["Echte Zaak"]))).resolves.toBeNull();
  });

  it("refuses when it could not look", async () => {
    await expect(
      demoCompanyRefusal(fakeClient([], { message: "timeout" })),
    ).resolves.toContain("mislukt");
  });
});
