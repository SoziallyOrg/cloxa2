import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@cloxa/db";
import { t } from "@cloxa/i18n";

const ORG = "10000000-0000-4000-8000-000000000001";
const PERSON = "40000000-0000-4000-8000-000000000001";

const state = vi.hoisted(() => ({
  role: "manager",
  gate: "ok",
  privileged: true as boolean | null,
  record: vi.fn(),
  load: vi.fn(),
}));

vi.mock("@/lib/auth/context", () => ({
  getAuthContext: async () => ({
    kind: "member",
    membership: { organizationId: ORG, role: state.role },
  }),
  manageGate: async () => ({ kind: state.gate }),
  loadPrivilegedCheck: async () => state.privileged,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/schedule/team-plan-load", () => ({ loadTeamPlan: state.load }));
vi.mock("@cloxa/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cloxa/db")>()),
  recordScheduleExport: state.record,
}));

const { GET } = await import("./route");

const get = (query = "?vanaf=2026-12-28") =>
  GET(new Request(`https://cloxa.test/manage/meer/exports/rooster/excel${query}`));

beforeEach(() => {
  vi.resetAllMocks();
  state.role = "manager";
  state.gate = "ok";
  state.privileged = true;
  state.load.mockResolvedValue({ sites: [], everyone: [], people: [] });
});

describe("the team's schedule for Excel", () => {
  it("is logged with its weeks and choices, then handed over", async () => {
    const response = await get(
      `?vanaf=2026-12-28&weken=2&persoon=${PERSON}&statuut=flexi`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain(
      "cloxa-rooster_2026-12-28_2027-01-10.csv",
    );
    expect(state.record).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      organizationId: ORG,
      periodFrom: "2026-12-28",
      periodTo: "2027-01-10",
      siteId: null,
      employeeId: PERSON,
      statute: "flexi",
    });
  });

  it("is not handed over without its row in the log", async () => {
    const refusal = (message: string, code: string) =>
      new RpcError("rpc_record_schedule_export", { message, code });
    state.record.mockRejectedValueOnce(refusal("export_rate_limited", "54000"));
    const tooMany = await get();
    expect(tooMany.status).toBe(429);
    expect(await tooMany.text()).toBe(t("exports.selfRateLimited"));

    state.record.mockRejectedValueOnce(refusal("not_authorized", "42501"));
    expect((await get()).status).toBe(403);

    state.record.mockRejectedValueOnce(refusal("unavailable", "57014"));
    await expect(get()).rejects.toThrow();
  });

  it("is refused, and reads nothing, for who may not have it", async () => {
    const refused = async () => {
      expect((await get()).status).toBe(403);
      expect(state.load).not.toHaveBeenCalled();
      expect(state.record).not.toHaveBeenCalled();
    };
    state.role = "employee";
    await refused();
    state.role = "manager";
    state.gate = "verify";
    await refused();
    state.gate = "ok";
    state.privileged = false;
    await refused();
    state.privileged = null;
    await refused();
  });
});
