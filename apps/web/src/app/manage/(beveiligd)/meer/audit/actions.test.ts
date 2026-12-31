import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@cloxa/db";

/** The owner's chain check: what reaches HQ, and only when the check really ran. */

const state = vi.hoisted(() => ({
  role: "owner",
  verifyChains: vi.fn(),
  opsReports: [] as [string, unknown][],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/context", () => ({
  requireManager: async () => ({
    membership: {
      organizationId: "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a03",
      role: state.role,
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/monitoring/report", () => ({
  reportOpsFailure: async (kind: string, code: unknown) => {
    state.opsReports.push([kind, code]);
  },
}));
vi.mock("@cloxa/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cloxa/db")>()),
  verifyChains: state.verifyChains,
}));

const { verifyChainsAction } = await import("./actions");

const EVENT = "3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e";
const ROW = "3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0f";

beforeEach(() => {
  state.role = "owner";
  state.opsReports = [];
  state.verifyChains.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("verifyChainsAction", () => {
  it("reports nothing when both chains verify", async () => {
    state.verifyChains.mockResolvedValue({
      clock_broken_event_id: null,
      audit_broken_row_id: null,
    });
    expect(await verifyChainsAction()).toMatchObject({
      ok: true,
      result: { ok: true },
    });
    expect(state.opsReports).toEqual([]);
  });

  it("reports each broken chain by name only", async () => {
    state.verifyChains.mockResolvedValue({
      clock_broken_event_id: EVENT,
      audit_broken_row_id: ROW,
    });
    const result = await verifyChainsAction();
    expect(result).toMatchObject({ ok: true, result: { ok: false } });
    expect(state.opsReports).toEqual([
      ["chain_integrity", "chain_clock"],
      ["chain_integrity", "chain_audit"],
    ]);
    expect(JSON.stringify(state.opsReports)).not.toContain("3f2b8c1e");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "3f2b8c1e",
    );
  });

  it("reports nothing when the check itself fails or is refused", async () => {
    state.verifyChains.mockRejectedValue(
      new RpcError("rpc_verify_chains", { message: "denied", code: "42501" }),
    );
    expect(await verifyChainsAction()).toEqual({
      ok: false,
      errorKey: "audit.verifyOwnerOnly",
    });
    state.role = "admin";
    expect(await verifyChainsAction()).toEqual({
      ok: false,
      errorKey: "audit.verifyOwnerOnly",
    });
    expect(state.opsReports).toEqual([]);
  });
});
