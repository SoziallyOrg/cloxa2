import { beforeEach, describe, expect, it, vi } from "vitest";

/** "Uit dienst": the chosen last day reaches the database, a bad one never does. */

const state = vi.hoisted(() => ({ offboardEmployee: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ requireManager: async () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({}),
  createServiceClient: vi.fn(),
  createOtpSender: vi.fn(),
}));
vi.mock("@/lib/manage/invite", () => ({ sendInviteToExisting: vi.fn() }));
vi.mock("@cloxa/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cloxa/db")>()),
  offboardEmployee: state.offboardEmployee,
}));

const { offboardEmployeeAction } = await import("./actions");

const EMPLOYEE = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a04";

beforeEach(() => {
  state.offboardEmployee.mockReset().mockResolvedValue("2026-12-20");
});

describe("offboardEmployeeAction", () => {
  it("passes the last working day on", async () => {
    await expect(offboardEmployeeAction(EMPLOYEE, "2026-12-20")).resolves.toEqual({
      ok: true,
    });
    expect(state.offboardEmployee).toHaveBeenCalledWith(expect.anything(), {
      employeeId: EMPLOYEE,
      leftAt: "2026-12-20",
    });
  });

  it("refuses an empty date instead of silently using today", async () => {
    await expect(offboardEmployeeAction(EMPLOYEE, "")).resolves.toEqual({
      ok: false,
      errorKey: "manageEmployee.errorLeftAtInvalid",
    });
    expect(state.offboardEmployee).not.toHaveBeenCalled();
  });
});
