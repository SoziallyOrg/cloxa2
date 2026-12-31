import { beforeEach, describe, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({
  server: true,
  clock: true,
  silent: false,
  asked: 0,
}));
vi.mock("@/lib/net/refresh", () => ({ serverReachable: async () => answers.server }));
vi.mock("./browser", () => ({
  renewShellCopy: async () => {
    answers.asked += 1;
    if (answers.silent) return new Promise<boolean>(() => undefined);
    return answers.clock;
  },
}));

const { clockLoads } = await import("./clock-loads");

beforeEach(() =>
  Object.assign(answers, { server: true, clock: true, silent: false, asked: 0 }),
);

describe("clockLoads", () => {
  it("needs a clock, not only a server", async () => {
    expect(await clockLoads()).toBe(true);
    // Our server is up, the database behind it is away.
    answers.clock = false;
    expect(await clockLoads()).toBe(false);
  });

  it("does not wait for ever for a worker that stopped", async () => {
    vi.useFakeTimers();
    answers.silent = true;
    const loads = clockLoads();
    await vi.advanceTimersByTimeAsync(35_000);
    expect(await loads).toBe(false);
    vi.useRealTimers();
  });

  it("asks for no page without a connection", async () => {
    answers.server = false;
    expect(await clockLoads()).toBe(false);
    expect(answers.asked).toBe(0);
  });
});
