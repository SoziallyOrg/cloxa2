import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `chooseSiteAction` with Next, Supabase and the site cookie replaced by
 * fakes: which site gets stored, and that a shift in progress blocks a switch.
 */

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const EMPLOYEE = "00000000-0000-4000-8000-0000000000e1";

const state = vi.hoisted(() => ({
  sites: [] as { id: string; name: string }[],
  status: [] as Record<string, unknown>[],
  stored: [] as string[],
  myStatus: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/navigation", () => ({
  RedirectType: { push: "push", replace: "replace" },
  redirect: (url: string, type?: string) => {
    throw new Error(`REDIRECT ${url} ${type ?? "push"}`);
  },
}));
vi.mock("@/lib/auth/context", () => ({
  requireEmployeeArea: async () => ({
    employeeId: EMPLOYEE,
    membership: { organizationId: "00000000-0000-4000-8000-0000000000o1" },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/clock/sites", () => ({
  loadClockingSites: async () => state.sites,
}));
vi.mock("@/lib/clock/site-cookie", () => ({
  setChosenSiteId: async (siteId: string) => {
    state.stored.push(siteId);
  },
}));
vi.mock("@cloxa/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cloxa/db")>()),
  myStatus: state.myStatus,
}));

const { chooseSiteAction } = await import("./actions");

function form(siteId: string): FormData {
  const data = new FormData();
  data.set("siteId", siteId);
  return data;
}

function statusRow(stateName: "off" | "working" | "on_break", siteId: string) {
  return {
    employee_id: EMPLOYEE,
    organization_id: "00000000-0000-4000-8000-0000000000o1",
    state: stateName,
    last_event_id: "00000000-0000-4000-8000-0000000000v1",
    last_event_type: stateName === "off" ? "clock_out" : "clock_in",
    last_event_site_id: siteId,
    last_event_occurred_at: "2026-12-10T08:00:00Z",
    open_shift_started_at: stateName === "off" ? null : "2026-12-10T08:00:00Z",
  };
}

beforeEach(() => {
  state.sites = [
    { id: A, name: "Gent" },
    { id: B, name: "Brugge" },
  ];
  state.status = [];
  state.stored = [];
  state.myStatus.mockReset();
  state.myStatus.mockImplementation(async () => state.status);
});

describe("chooseSiteAction", () => {
  it("stores another own site while off", async () => {
    state.status = [statusRow("off", A)];
    await expect(chooseSiteAction(form(B))).rejects.toThrow("REDIRECT /app replace");
    expect(state.stored).toEqual([B]);
  });

  it("stores the first choice for someone who never clocked", async () => {
    await expect(chooseSiteAction(form(A))).rejects.toThrow("REDIRECT /app replace");
    expect(state.stored).toEqual([A]);
  });

  it("refuses a switch while working", async () => {
    state.status = [statusRow("working", A)];
    await expect(chooseSiteAction(form(B))).rejects.toThrow("REDIRECT /app replace");
    expect(state.stored).toEqual([]);
  });

  it("refuses a switch while on a break", async () => {
    state.status = [statusRow("on_break", A)];
    await expect(chooseSiteAction(form(B))).rejects.toThrow("REDIRECT /app replace");
    expect(state.stored).toEqual([]);
  });

  it("refuses a site that isn't assigned", async () => {
    await expect(
      chooseSiteAction(form("00000000-0000-4000-8000-0000000000ff")),
    ).rejects.toThrow("REDIRECT /app replace");
    expect(state.stored).toEqual([]);
  });

  it("stores nothing when the status can't be read", async () => {
    state.myStatus.mockRejectedValue(new Error("down"));
    await expect(chooseSiteAction(form(B))).rejects.toThrow("REDIRECT /app replace");
    expect(state.stored).toEqual([]);
  });
});
