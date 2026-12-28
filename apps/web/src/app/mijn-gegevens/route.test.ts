import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@cloxa/db";
import { t } from "@cloxa/i18n";

const state = vi.hoisted(() => ({
  myDataExport: vi.fn(),
  recordSelfExport: vi.fn(),
  loadSnapshotInput: vi.fn(),
}));

vi.mock("@/lib/auth/context", () => ({
  getAuthContext: async () => ({
    kind: "member",
    employeeId: "40000000-0000-4000-8000-000000000001",
    membership: { organizationId: "10000000-0000-4000-8000-000000000001" },
    claims: { userId: "00000000-0000-4000-8000-000000000001" },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/exports/load", () => ({ loadSnapshotInput: state.loadSnapshotInput }));
vi.mock("@cloxa/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cloxa/db")>()),
  myDataExport: state.myDataExport,
  recordSelfExport: state.recordSelfExport,
}));

const allData = await import("./route");
const ownHours = await import("../app/uren/export/route");

const refusal = (message: string, code: string) =>
  new RpcError("rpc_test", { message, code });

beforeEach(() => vi.resetAllMocks());

describe("too many downloads in an hour", () => {
  it("says so for all own data", async () => {
    state.myDataExport.mockRejectedValue(refusal("export_rate_limited", "54000"));
    const response = await allData.GET();
    expect(response.status).toBe(429);
    expect(response.headers.get("Content-Disposition")).toBeNull();
    expect(await response.text()).toBe(t("exports.selfRateLimited"));
  });

  it("says so for the own hours, and reads none", async () => {
    state.recordSelfExport.mockRejectedValue(refusal("export_rate_limited", "54000"));
    const month = new Date().toISOString().slice(0, 7);
    const response = await ownHours.GET(
      new Request(`https://cloxa.test/app/uren/export?maand=${month}`),
    );
    expect(response.status).toBe(429);
    expect(await response.text()).toBe(t("exports.selfRateLimited"));
    expect(state.loadSnapshotInput).not.toHaveBeenCalled();
  });

  it("keeps the other answers", async () => {
    state.myDataExport.mockRejectedValue(refusal("not_authorized", "42501"));
    const response = await allData.GET();
    expect(response.status).toBe(403);
    expect(await response.text()).toBe(t("exports.downloadDenied"));
  });
});
