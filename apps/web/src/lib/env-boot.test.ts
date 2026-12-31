import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { checkEnvAtBoot, configIssueSummary } from "./env-boot";

const schema = z
  .object({ SECRET: z.string().min(32), SITE: z.url() })
  .refine((value) => value.SECRET !== value.SITE, { message: "Must differ" });

function zodErrorFor(input: unknown): unknown {
  const result = schema.safeParse(input);
  if (result.success) throw new Error("expected a failure");
  return result.error;
}

describe("configIssueSummary", () => {
  it("lists variable names only, never values", () => {
    const names = configIssueSummary(zodErrorFor({ SECRET: "hunter2", SITE: "nope" }));
    expect(names).toEqual(["SECRET", "SITE"]);
    expect(names?.join(" ")).not.toContain("hunter2");
  });

  it("uses our own message for root-level checks", () => {
    const value = "x".repeat(32);
    expect(configIssueSummary(zodErrorFor({ SECRET: value, SITE: value }))).toEqual([
      "SITE",
      "Must differ",
    ]);
  });

  it("returns null for errors that are not zod errors", () => {
    expect(configIssueSummary(new Error("boom"))).toBeNull();
  });
});

describe("checkEnvAtBoot", () => {
  it("does nothing when the env loads", async () => {
    const exit = vi.fn<(code: number) => never>();
    await checkEnvAtBoot(async () => ({}), exit);
    expect(exit).not.toHaveBeenCalled();
  });

  it("logs the variable names and exits 1 when the env is invalid", async () => {
    const exit = vi.fn<(code: number) => never>();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = zodErrorFor({ SECRET: "hunter2", SITE: "https://cloxa.example" });
    await checkEnvAtBoot(() => Promise.reject(error), exit);
    expect(exit).toHaveBeenCalledWith(1);
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("SECRET");
    expect(logged).not.toContain("hunter2");
    log.mockRestore();
  });
});
