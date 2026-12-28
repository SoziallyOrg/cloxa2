import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const health = vi.fn<() => Promise<boolean>>();
vi.mock("@cloxa/db", () => ({ health }));
vi.mock("@/lib/supabase/server", () => ({ createAnonClient: () => ({}) }));

type Get = () => Promise<Response>;

/** A fresh server: nothing remembered yet. */
async function freshRoute(): Promise<Get> {
  vi.resetModules();
  return (await import("./route")).GET;
}

beforeEach(() => {
  vi.useFakeTimers();
  health.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /healthz/diep", () => {
  it("is ok when the database answers and the jobs ran", async () => {
    health.mockResolvedValue(true);
    const response = await (await freshRoute())();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("gives the same bare 503 for a failed job and an error of the database", async () => {
    health.mockResolvedValueOnce(false);
    const job = await (await freshRoute())();
    health.mockRejectedValueOnce(new Error("project paused at db.example"));
    const database = await (await freshRoute())();
    for (const response of [job, database]) {
      expect(response.status).toBe(503);
      expect(await response.text()).toBe('{"status":"fout"}');
    }
  });

  it("does not wait longer than five seconds for the database", async () => {
    health.mockReturnValue(new Promise(() => undefined));
    const GET = await freshRoute();
    const response = GET();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await response).status).toBe(503);
  });

  it("asks the database at most once a minute, also for requests at the same moment", async () => {
    health.mockResolvedValue(true);
    const GET = await freshRoute();
    await Promise.all([GET(), GET(), GET()]);
    vi.advanceTimersByTime(59_000);
    await GET();
    expect(health).toHaveBeenCalledTimes(1);

    health.mockResolvedValue(false);
    vi.advanceTimersByTime(1_000);
    expect((await GET()).status).toBe(503);
    expect(health).toHaveBeenCalledTimes(2);
  });
});
