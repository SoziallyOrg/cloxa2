import { describe, expect, it } from "vitest";

import {
  acceptInvitation,
  amPrivileged,
  adminMfaResetInfo,
  adminResetMfa,
  authAttempt,
  authAttemptUndo,
  authLinkFailure,
  clock,
  clockOffline,
  CLOSED_ORGANIZATION_GRACE_DAYS,
  closedGraceEndsAt,
  confirmInvitationResent,
  createSite,
  createStaff,
  exportCorrections,
  exportCorrectionsInput,
  declineInvitation,
  hasLeaverRecords,
  health,
  invitedAuthUserId,
  inviteExistingEmployee,
  inviteMember,
  kioskClock,
  kioskPair,
  kioskBoard,
  kioskStatus,
  kioskVisit,
  managerCorrect,
  managerCorrectInput,
  lastClockEvents,
  managerCorrectionAuthors,
  myClosedOrganizations,
  myPendingInvitations,
  offboardEmployee,
  requestCorrection,
  resendInvitation,
  revokeInvitation,
  RpcError,
  schedulePatternSchema,
  setEmployeeModuleData,
  setEmployeePin,
  setEmployeeStatute,
  setManagerSites,
  changeMemberRole,
  setOrgModule,
  updateEmployee,
  updateOrgSettings,
  updateSite,
  scheduleForInput,
  schedulesFor,
  signOutEverywhere,
  submitPilotRequest,
  recordExportDownloadInput,
  type CloxaClient,
} from "./rpc";

const ID_A = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a01";
const ID_B = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a02";
const HASH = "a".repeat(64);

interface Call {
  fn: string;
  args: unknown;
}

/**
 * rpc_schedules_for behind PostgREST: ordered and ranged by the caller, and
 * never more than 1000 rows per response. `failFrom`: the page at that offset
 * is refused.
 */
function pagedClient(count: number, failFrom?: number) {
  const rows = Array.from({ length: count }, (_, at) => ({
    employee_id: ID_A,
    day: "2027-03-22",
    start_at: `row-${at}`,
    end_at: "2027-03-22T15:00:00+00:00",
  }));
  const orders: string[] = [];
  const ranges: [number, number][] = [];
  const client = {
    rpc: () => {
      let [from, to] = [0, 999];
      const builder = {
        order(column: string) {
          orders.push(column);
          return builder;
        },
        range(first: number, last: number) {
          [from, to] = [first, last];
          ranges.push([first, last]);
          return builder;
        },
        then(resolve: (response: unknown) => unknown) {
          const response =
            from === failFrom
              ? { data: null, error: { message: "boom", code: "57014" } }
              : { data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null };
          return Promise.resolve(response).then(resolve);
        },
      };
      return builder;
    },
  } as unknown as CloxaClient;
  return { client, orders, ranges };
}

const weekFor = (client: CloxaClient) =>
  schedulesFor(client, {
    organizationId: ID_B,
    employeeIds: [ID_A],
    from: "2027-03-22",
    to: "2027-03-28",
  });

/** Records rpc calls and answers with a fixed response. */
function fakeClient(response: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const client = {
    rpc: (fn: string, args?: unknown) => {
      calls.push({ fn, args });
      return Promise.resolve(response);
    },
  } as unknown as CloxaClient;
  return { client, calls };
}

describe("requestCorrection", () => {
  it("maps an adjustment to targets and proposed events", async () => {
    const { client, calls } = fakeClient({ data: { id: ID_B }, error: null });

    await requestCorrection(client, {
      kind: "adjust",
      events: [{ targetEventId: ID_A, occurredAt: "2026-09-01T08:00:00+02:00" }],
      reason: "  Vergeten in te klokken  ",
    });

    expect(calls).toEqual([
      {
        fn: "rpc_request_correction",
        args: {
          p_kind: "adjust",
          p_target_event_ids: [ID_A],
          p_proposed: {
            events: [
              { target_event_id: ID_A, occurred_at: "2026-09-01T08:00:00+02:00" },
            ],
          },
          p_reason: "Vergeten in te klokken",
        },
      },
    ]);
  });

  it("maps a removal to targets only", async () => {
    const { client, calls } = fakeClient({ data: { id: ID_B }, error: null });

    await requestCorrection(client, {
      kind: "remove",
      targetEventIds: [ID_A],
      reason: "Fout",
    });

    expect(calls[0]?.args).toEqual({
      p_kind: "remove",
      p_target_event_ids: [ID_A],
      p_proposed: {},
      p_reason: "Fout",
    });
  });

  it("rejects local times, long reasons and duplicate targets before calling", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });

    await expect(
      requestCorrection(client, {
        kind: "add",
        events: [{ type: "clock_in", occurredAt: "2026-09-01T08:00:00", siteId: ID_A }],
        reason: "x",
      }),
    ).rejects.toThrow();
    await expect(
      requestCorrection(client, {
        kind: "remove",
        targetEventIds: [ID_A],
        reason: "x".repeat(281),
      }),
    ).rejects.toThrow();
    await expect(
      requestCorrection(client, {
        kind: "remove",
        targetEventIds: [ID_A, ID_A],
        reason: "x",
      }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("turns a database refusal into an RpcError with the machine code", async () => {
    const { client } = fakeClient({
      data: null,
      error: {
        message: "invalid_sequence",
        code: "P0001",
        details: "state=off type=clock_out",
      },
    });

    const error = await requestCorrection(client, {
      kind: "remove",
      targetEventIds: [ID_A],
      reason: "x",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RpcError);
    expect(error).toMatchObject({
      rpc: "rpc_request_correction",
      code: "P0001",
      message: "invalid_sequence",
      details: "state=off type=clock_out",
    });
  });
});

describe("managerCorrect", () => {
  it("maps a forgotten clock-out to an add for the employee", async () => {
    const { client, calls } = fakeClient({ data: { id: ID_B }, error: null });

    await managerCorrect(client, {
      employeeId: ID_A,
      kind: "add",
      events: [
        { type: "clock_out", occurredAt: "2026-09-01T17:00:00+02:00", siteId: ID_B },
      ],
      reason: "  Vergeten uit te klokken  ",
    });

    expect(calls).toEqual([
      {
        fn: "rpc_manager_correct",
        args: {
          p_employee_id: ID_A,
          p_kind: "add",
          p_target_event_ids: [],
          p_proposed: {
            events: [
              {
                type: "clock_out",
                occurred_at: "2026-09-01T17:00:00+02:00",
                site_id: ID_B,
              },
            ],
          },
          p_reason: "Vergeten uit te klokken",
        },
      },
    ]);
  });

  it("maps an adjustment and a removal like an employee request", async () => {
    const { client, calls } = fakeClient({ data: { id: ID_B }, error: null });

    await managerCorrect(client, {
      employeeId: ID_A,
      kind: "adjust",
      events: [{ targetEventId: ID_B, occurredAt: "2026-09-01T08:00:00Z" }],
      reason: "Later begonnen",
    });
    await managerCorrect(client, {
      employeeId: ID_A,
      kind: "remove",
      targetEventIds: [ID_B],
      reason: "Dubbel",
    });

    expect(calls.map((call) => call.args)).toEqual([
      {
        p_employee_id: ID_A,
        p_kind: "adjust",
        p_target_event_ids: [ID_B],
        p_proposed: {
          events: [{ target_event_id: ID_B, occurred_at: "2026-09-01T08:00:00Z" }],
        },
        p_reason: "Later begonnen",
      },
      {
        p_employee_id: ID_A,
        p_kind: "remove",
        p_target_event_ids: [ID_B],
        p_proposed: {},
        p_reason: "Dubbel",
      },
    ]);
  });

  it("requires the employee and a reason of 1 to 280 characters", () => {
    const base = { kind: "remove", targetEventIds: [ID_B] };

    expect(
      managerCorrectInput.safeParse({ ...base, employeeId: ID_A, reason: "x" }).success,
    ).toBe(true);
    expect(
      managerCorrectInput.safeParse({
        ...base,
        employeeId: ID_A,
        reason: "x".repeat(280),
      }).success,
    ).toBe(true);
    expect(managerCorrectInput.safeParse({ ...base, reason: "x" }).success).toBe(false);
    expect(
      managerCorrectInput.safeParse({ ...base, employeeId: "e8", reason: "x" }).success,
    ).toBe(false);
    expect(managerCorrectInput.safeParse({ ...base, employeeId: ID_A }).success).toBe(
      false,
    );
    expect(
      managerCorrectInput.safeParse({ ...base, employeeId: ID_A, reason: "   " })
        .success,
    ).toBe(false);
    expect(
      managerCorrectInput.safeParse({
        ...base,
        employeeId: ID_A,
        reason: "x".repeat(281),
      }).success,
    ).toBe(false);
  });

  it("keeps the bounds of an employee request and refuses unknown keys", () => {
    const event = (hour: number) => ({
      type: "clock_in",
      occurredAt: `2026-09-01T${String(hour).padStart(2, "0")}:00:00Z`,
      siteId: ID_B,
    });
    const add = { employeeId: ID_A, kind: "add", reason: "x" };

    expect(
      managerCorrectInput.safeParse({
        ...add,
        events: Array.from({ length: 8 }, (_, hour) => event(hour)),
      }).success,
    ).toBe(true);
    expect(
      managerCorrectInput.safeParse({
        ...add,
        events: Array.from({ length: 9 }, (_, hour) => event(hour)),
      }).success,
    ).toBe(false);
    expect(
      managerCorrectInput.safeParse({ ...add, events: [event(9), event(8)] }).success,
    ).toBe(false);
    expect(
      managerCorrectInput.safeParse({
        ...add,
        events: [{ ...event(8), occurredAt: "2026-09-01T08:00:00" }],
      }).success,
    ).toBe(false);
    expect(
      managerCorrectInput.safeParse({
        employeeId: ID_A,
        kind: "remove",
        targetEventIds: [ID_B, ID_B],
        reason: "x",
      }).success,
    ).toBe(false);
    expect(
      managerCorrectInput.safeParse({
        employeeId: ID_A,
        kind: "remove",
        targetEventIds: [ID_B],
        reason: "x",
        organizationId: ID_A,
      }).success,
    ).toBe(false);
  });

  it("turns a database refusal into an RpcError with the machine code", async () => {
    const { client } = fakeClient({
      data: null,
      error: { message: "self_correction_not_allowed", code: "42501" },
    });

    const error = await managerCorrect(client, {
      employeeId: ID_A,
      kind: "remove",
      targetEventIds: [ID_B],
      reason: "x",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RpcError);
    expect(error).toMatchObject({
      rpc: "rpc_manager_correct",
      code: "42501",
      message: "self_correction_not_allowed",
    });
  });
});

describe("schedulePatternSchema", () => {
  it("accepts sorted blocks, a 24:00 end and one overnight last block", () => {
    expect(
      schedulePatternSchema.safeParse({
        mon: [
          { start: "08:00", end: "12:00" },
          { start: "12:30", end: "24:00" },
        ],
        sat: [{ start: "22:00", end: "06:00" }],
        exceptions: [{ date: "2026-12-24", blocks: [] }],
      }).success,
    ).toBe(true);
  });

  it.each([
    [
      "overlap",
      {
        mon: [
          { start: "08:00", end: "12:00" },
          { start: "11:00", end: "13:00" },
        ],
      },
    ],
    [
      "block after overnight",
      {
        mon: [
          { start: "22:00", end: "02:00" },
          { start: "23:00", end: "23:30" },
        ],
      },
    ],
    ["zero length", { mon: [{ start: "08:00", end: "08:00" }] }],
    ["unknown day", { monday: [] }],
    ["bad time", { mon: [{ start: "8:00", end: "12:00" }] }],
    [
      "duplicate exception",
      {
        exceptions: [
          { date: "2026-12-24", blocks: [] },
          { date: "2026-12-24", blocks: [] },
        ],
      },
    ],
  ])("rejects %s", (_label, pattern) => {
    expect(schedulePatternSchema.safeParse(pattern).success).toBe(false);
  });

  it("limits schedule reads to 93 days", () => {
    expect(
      scheduleForInput.safeParse({
        employeeId: ID_A,
        from: "2027-01-01",
        to: "2027-04-03",
      }).success,
    ).toBe(true);
    expect(
      scheduleForInput.safeParse({
        employeeId: ID_A,
        from: "2027-01-01",
        to: "2027-04-04",
      }).success,
    ).toBe(false);
    expect(
      scheduleForInput.safeParse({
        employeeId: ID_A,
        from: "2027-01-02",
        to: "2027-01-01",
      }).success,
    ).toBe(false);
  });
});

describe("service and member RPCs", () => {
  it("sends hashes as bytea hex and returns the first row", async () => {
    const { client, calls } = fakeClient({
      data: [{ allowed: false, retry_after: 812, paused: false, network: true }],
      error: null,
    });
    const PAIR = "c".repeat(64);

    await expect(
      authAttempt(client, {
        kind: "otp_request",
        emailHash: HASH,
        ipHash: HASH,
        pairHash: PAIR,
      }),
    ).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 812,
      paused: false,
      network: true,
    });
    expect(calls[0]?.args).toEqual({
      p_kind: "otp_request",
      p_email_hash: `\\x${HASH}`,
      p_ip_hash: `\\x${HASH}`,
      p_subject_hash: `\\x${PAIR}`,
    });
  });

  it("sends the flow as subject for code checks and the user for TOTP", async () => {
    const { client, calls } = fakeClient({
      data: [{ allowed: true, retry_after: 0, paused: false }],
      error: null,
    });
    const FLOW = "b".repeat(64);

    await authAttempt(client, {
      kind: "otp_verify",
      emailHash: HASH,
      flowHash: FLOW,
      ipHash: HASH,
    });
    await authAttempt(client, { kind: "totp_verify", userHash: FLOW });
    await authAttempt(client, { kind: "link_verify", ipHash: HASH });

    expect(calls.map((call) => call.args)).toEqual([
      {
        p_kind: "otp_verify",
        p_email_hash: `\\x${HASH}`,
        p_ip_hash: `\\x${HASH}`,
        p_subject_hash: `\\x${FLOW}`,
      },
      {
        p_kind: "totp_verify",
        p_email_hash: null,
        p_ip_hash: null,
        p_subject_hash: `\\x${FLOW}`,
      },
      {
        p_kind: "link_verify",
        p_email_hash: null,
        p_ip_hash: `\\x${HASH}`,
        p_subject_hash: null,
      },
    ]);
  });

  it("sends a null IP (and no pair) when the client IP is unknown", async () => {
    const { client, calls } = fakeClient({
      data: [{ allowed: false, retry_after: 300, paused: true }],
      error: null,
    });

    await authAttempt(client, {
      kind: "otp_request",
      emailHash: HASH,
      ipHash: null,
      pairHash: null,
    });
    await expect(
      authAttempt(client, { kind: "link_verify", ipHash: null }),
    ).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 300,
      paused: true,
      network: false,
    });

    expect(calls.map((call) => call.args)).toEqual([
      {
        p_kind: "otp_request",
        p_email_hash: `\\x${HASH}`,
        p_ip_hash: null,
        p_subject_hash: null,
      },
      {
        p_kind: "link_verify",
        p_email_hash: null,
        p_ip_hash: null,
        p_subject_hash: null,
      },
    ]);
  });

  it("takes one TOTP attempt back, by the user hash", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await authAttemptUndo(client, { userHash: HASH });
    expect(calls[0]).toEqual({
      fn: "rpc_auth_attempt_undo",
      args: { p_subject_hash: `\\x${HASH}` },
    });
  });

  it("never lets a TOTP check carry an email", async () => {
    const { client } = fakeClient({ data: [], error: null });
    await expect(
      authAttempt(client, {
        kind: "totp_verify",
        userHash: HASH,
        emailHash: HASH,
      } as never),
    ).rejects.toThrow();
  });

  it("requires the email + IP pair exactly when the IP is known", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await expect(
      authAttempt(client, { kind: "otp_request", emailHash: HASH } as never),
    ).rejects.toThrow();
    await expect(
      authAttempt(client, {
        kind: "otp_request",
        emailHash: HASH,
        ipHash: HASH,
        pairHash: null,
      }),
    ).rejects.toThrow();
    await expect(
      authAttempt(client, {
        kind: "otp_request",
        emailHash: HASH,
        ipHash: null,
        pairHash: HASH,
      }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("records a link failure with or without an IP", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await authLinkFailure(client, { ipHash: HASH });
    await authLinkFailure(client, { ipHash: null });
    expect(calls).toEqual([
      { fn: "rpc_auth_link_failure", args: { p_ip_hash: `\\x${HASH}` } },
      { fn: "rpc_auth_link_failure", args: { p_ip_hash: null } },
    ]);
  });

  it("normalizes the invited email and omits unset optional fields", async () => {
    const { client, calls } = fakeClient({ data: ID_B, error: null });

    await expect(
      inviteMember(client, {
        organizationId: ID_A,
        email: "  Nieuw@Example.TEST ",
        role: "employee",
        displayName: "Nieuwe Medewerker",
        siteIds: [ID_B],
      }),
    ).resolves.toBe(ID_B);
    expect(calls[0]?.args).toEqual({
      p_org: ID_A,
      p_email: "nieuw@example.test",
      p_role: "employee",
      p_display_name: "Nieuwe Medewerker",
      p_site_ids: [ID_B],
    });
  });

  it("invites an existing employee with only the record id, the email and an optional role", async () => {
    const { client, calls } = fakeClient({ data: ID_B, error: null });

    await expect(
      inviteExistingEmployee(client, { employeeId: ID_A, email: " Jan@Example.TEST " }),
    ).resolves.toBe(ID_B);
    expect(calls[0]).toEqual({
      fn: "rpc_invite_existing_employee",
      args: { p_employee_id: ID_A, p_email: "jan@example.test" },
    });
    await expect(
      inviteExistingEmployee(client, {
        employeeId: ID_A,
        email: "jan@example.test",
        role: "manager",
      }),
    ).resolves.toBe(ID_B);
    expect(calls[1]?.args).toEqual({
      p_employee_id: ID_A,
      p_email: "jan@example.test",
      p_role: "manager",
    });
  });

  it("refuses name, code or sites for an existing employee", async () => {
    const { client, calls } = fakeClient({ data: ID_B, error: null });

    await expect(
      inviteExistingEmployee(client, {
        employeeId: ID_A,
        email: "jan@example.test",
        displayName: "Andere naam",
      } as never),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("returns zero revoked sessions as a number, not an error", async () => {
    const { client } = fakeClient({ data: 0, error: null });
    await expect(signOutEverywhere(client, { employeeId: ID_A })).resolves.toBe(0);
  });
});

describe("review rules", () => {
  it("rejects proposals whose times do not strictly increase", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });

    await expect(
      requestCorrection(client, {
        kind: "add",
        events: [
          { type: "clock_in", occurredAt: "2026-09-01T08:00:00Z", siteId: ID_A },
          { type: "clock_out", occurredAt: "2026-09-01T10:00:00+02:00", siteId: ID_A },
        ],
        reason: "x",
      }),
    ).rejects.toThrow("proposed times must strictly increase");
    expect(calls).toHaveLength(0);
  });

  it("revokes an invitation by id", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });

    await expect(revokeInvitation(client, { id: ID_A })).resolves.toBeUndefined();
    expect(calls).toEqual([{ fn: "rpc_revoke_invitation", args: { p_id: ID_A } }]);
  });
});

describe("kiosk RPCs", () => {
  const SECRET = "ab".repeat(32);

  it("returns the device secret after pairing", async () => {
    const { client, calls } = fakeClient({
      data: [
        { ok: true, error_code: null, device_secret: SECRET, device_name: "Ingang" },
      ],
      error: null,
    });
    await expect(kioskPair(client, { code: "ABCD2345" })).resolves.toEqual({
      ok: true,
      deviceSecret: SECRET,
      deviceName: "Ingang",
    });
    expect(calls).toEqual([{ fn: "rpc_kiosk_pair", args: { p_code: "ABCD2345" } }]);
  });

  it("returns a refused pairing as a value", async () => {
    const { client } = fakeClient({
      data: [
        {
          ok: false,
          error_code: "pairing_paused",
          device_secret: null,
          device_name: null,
        },
      ],
      error: null,
    });
    await expect(kioskPair(client, { code: "ABCD2345" })).resolves.toEqual({
      ok: false,
      error: "pairing_paused",
    });
  });

  it("never sends a code with ambiguous characters", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await expect(kioskPair(client, { code: "ABCD1O23" })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("maps a refused PIN with its tries left", async () => {
    const { client, calls } = fakeClient({
      data: [
        {
          ok: false,
          error_code: "pin_invalid",
          tries_left: 2,
          retry_after: null,
          state: null,
          occurred_at: null,
        },
      ],
      error: null,
    });
    await expect(
      kioskStatus(client, { deviceSecret: SECRET, employeeId: ID_A, pin: "2580" }),
    ).resolves.toEqual({
      ok: false,
      error: "pin_invalid",
      triesLeft: 2,
      retryAfterSeconds: null,
    });
    expect(calls).toEqual([
      {
        fn: "rpc_kiosk_status",
        args: { p_device_secret: SECRET, p_employee_id: ID_A, p_pin: "2580" },
      },
    ]);
  });

  const board = {
    organization_name: "Bakkerij",
    site_name: "Centrum",
    roster_view: "status",
    people: [
      {
        employee_id: ID_A,
        display_name: "Jan Demo",
        initials: "JD",
        has_pin: true,
        state: "working",
        events: null,
      },
    ],
  };

  it("maps a tablet's start screen", async () => {
    const { client } = fakeClient({ data: board, error: null });
    await expect(kioskBoard(client, { deviceSecret: SECRET })).resolves.toEqual({
      organizationName: "Bakkerij",
      siteName: "Centrum",
      rosterView: "status",
      people: [
        {
          employeeId: ID_A,
          displayName: "Jan Demo",
          initials: "JD",
          hasPin: true,
          state: "working",
          events: null,
        },
      ],
    });
  });

  it("refuses a start screen it does not understand", async () => {
    const { client } = fakeClient({
      data: { ...board, roster_view: "everything" },
      error: null,
    });
    await expect(kioskBoard(client, { deviceSecret: SECRET })).rejects.toThrow();
  });

  const visit = (record: unknown) => [
    {
      ok: true,
      error_code: null,
      tries_left: null,
      retry_after: null,
      state: "off",
      occurred_at: null,
      record,
    },
  ];

  it("gives the own record after the PIN only when the database sent it", async () => {
    const input = { deviceSecret: SECRET, employeeId: ID_A, pin: "2580" };
    const without = fakeClient({ data: visit(null), error: null });
    await expect(kioskVisit(without.client, input)).resolves.toEqual({
      result: { ok: true, state: "off", occurredAt: null },
      record: null,
    });
    const events = [
      { type: "clock_in", at: "2026-12-27T07:02:00+00:00", corrected: false },
    ];
    const withRecord = fakeClient({
      data: visit({ week_start: "2026-12-20T23:00:00+00:00", events }),
      error: null,
    });
    await expect(kioskVisit(withRecord.client, input)).resolves.toMatchObject({
      record: { weekStart: "2026-12-20T23:00:00+00:00", events },
    });
  });

  it("maps a recorded kiosk event to the new state and server time", async () => {
    const { client } = fakeClient({
      data: [
        {
          ok: true,
          error_code: null,
          tries_left: null,
          retry_after: null,
          state: "working",
          occurred_at: "2026-09-29T06:02:00+00:00",
        },
      ],
      error: null,
    });
    await expect(
      kioskClock(client, {
        deviceSecret: SECRET,
        employeeId: ID_A,
        pin: "2580",
        type: "clock_in",
        idempotencyKey: ID_B,
      }),
    ).resolves.toEqual({
      ok: true,
      state: "working",
      occurredAt: "2026-09-29T06:02:00+00:00",
    });
  });

  it("rejects malformed PINs and secrets before calling", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await expect(
      kioskStatus(client, { deviceSecret: SECRET, employeeId: ID_A, pin: "123" }),
    ).rejects.toThrow();
    await expect(
      kioskStatus(client, { deviceSecret: "nope", employeeId: ID_A, pin: "2580" }),
    ).rejects.toThrow();
    await expect(
      setEmployeePin(client, { employeeId: ID_A, pin: "1234567" }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("sets a PIN for an employee and turns a refusal into an RpcError", async () => {
    const { client, calls } = fakeClient({
      data: null,
      error: { message: "pin_too_simple", code: "22023" },
    });
    await expect(
      setEmployeePin(client, { employeeId: ID_A, pin: "1234" }),
    ).rejects.toMatchObject({
      name: "RpcError",
      message: "pin_too_simple",
    });
    expect(calls).toEqual([
      { fn: "rpc_set_employee_pin", args: { p_employee_id: ID_A, p_pin: "1234" } },
    ]);
  });
});

describe("clockOffline", () => {
  const input = {
    type: "clock_in" as const,
    idempotencyKey: ID_A,
    siteId: ID_B,
    capturedAt: "2026-09-28T06:02:00.000Z",
  };

  it("sends the captured time and maps a recorded event", async () => {
    const { client, calls } = fakeClient({
      data: [
        { outcome: "recorded", event_id: ID_B, correction_id: null, reason: null },
      ],
      error: null,
    });
    await expect(clockOffline(client, input)).resolves.toEqual({
      outcome: "recorded",
      eventId: ID_B,
    });
    expect(calls).toEqual([
      {
        fn: "rpc_clock_offline",
        args: {
          p_type: "clock_in",
          p_idempotency_key: ID_A,
          p_site_id: ID_B,
          p_client_captured_at: "2026-09-28T06:02:00.000Z",
        },
      },
    ]);
  });

  it("maps a late event recorded at sync time with its adjust request", async () => {
    const late = fakeClient({
      data: [
        {
          outcome: "recorded",
          event_id: ID_B,
          correction_id: ID_A,
          reason: "offline_skew",
        },
      ],
      error: null,
    });
    await expect(clockOffline(late.client, input)).resolves.toEqual({
      outcome: "recorded",
      eventId: ID_B,
      late: { correctionId: ID_A },
    });

    const capped = fakeClient({
      data: [
        {
          outcome: "recorded",
          event_id: ID_B,
          correction_id: null,
          reason: "offline_skew",
        },
      ],
      error: null,
    });
    await expect(clockOffline(capped.client, input)).resolves.toEqual({
      outcome: "recorded",
      eventId: ID_B,
      late: { correctionId: null },
    });
  });

  it("returns a correction request and a refusal as values", async () => {
    const requested = fakeClient({
      data: [
        {
          outcome: "correction_requested",
          event_id: null,
          correction_id: ID_B,
          reason: "later_event_exists",
        },
      ],
      error: null,
    });
    await expect(clockOffline(requested.client, input)).resolves.toEqual({
      outcome: "correction_requested",
      correctionId: ID_B,
      reason: "later_event_exists",
    });

    const rejected = fakeClient({
      data: [
        {
          outcome: "rejected",
          event_id: null,
          correction_id: null,
          reason: "offline_disabled",
        },
      ],
      error: null,
    });
    await expect(clockOffline(rejected.client, input)).resolves.toEqual({
      outcome: "rejected",
      reason: "offline_disabled",
    });
  });

  it("rejects a local time before calling", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await expect(
      clockOffline(client, { ...input, capturedAt: "2026-09-28T08:02:00" }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("offboarding and org settings", () => {
  it("offboards without a last day unless one is given", async () => {
    const { client, calls } = fakeClient({ data: "2026-09-28", error: null });
    await expect(offboardEmployee(client, { employeeId: ID_A })).resolves.toBe(
      "2026-09-28",
    );
    await offboardEmployee(client, { employeeId: ID_A, leftAt: "2026-09-27" });
    expect(calls).toEqual([
      { fn: "rpc_offboard_employee", args: { p_employee_id: ID_A } },
      {
        fn: "rpc_offboard_employee",
        args: { p_employee_id: ID_A, p_left_at: "2026-09-27" },
      },
    ]);
  });

  it("asks whether a leaver has records, and treats false as an answer", async () => {
    const { client, calls } = fakeClient({ data: false, error: null });
    await expect(hasLeaverRecords(client)).resolves.toBe(false);
    expect(calls).toEqual([{ fn: "rpc_has_leaver_records", args: undefined }]);
  });

  it("reads the health of the jobs as one yes or no", async () => {
    const { client, calls } = fakeClient({ data: false, error: null });
    await expect(health(client)).resolves.toBe(false);
    expect(calls).toEqual([{ fn: "rpc_health", args: undefined }]);
  });

  it("asks whether the caller is still privileged, and treats false as an answer", async () => {
    const organizationId = "10000000-0000-4000-8000-000000000001";
    const { client, calls } = fakeClient({ data: false, error: null });
    await expect(amPrivileged(client, { organizationId })).resolves.toBe(false);
    expect(calls).toEqual([
      { fn: "rpc_am_privileged", args: { p_organization_id: organizationId } },
    ]);
    await expect(amPrivileged(client, { organizationId: "nope" })).rejects.toThrow();
  });

  it("lists the organizations that closed and suspended the caller", async () => {
    const rows = [
      {
        organization_name: "Bakkerij",
        closed_at: "2026-12-11T10:00:00+00:00",
        grace_ends_at: "2027-01-10T10:00:00+00:00",
      },
    ];
    const { client, calls } = fakeClient({ data: rows, error: null });
    await expect(myClosedOrganizations(client)).resolves.toEqual(rows);
    expect(calls).toEqual([{ fn: "rpc_my_closed_organizations", args: undefined }]);
  });

  it("ends the grace period 30 days after closing, like the database", () => {
    expect(CLOSED_ORGANIZATION_GRACE_DAYS).toBe(30);
    expect(closedGraceEndsAt("2026-12-11T10:00:00+00:00").toISOString()).toBe(
      "2027-01-10T10:00:00.000Z",
    );
  });

  it("maps the settings and refuses out-of-range values before calling", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    const valid = {
      organizationId: ID_A,
      retentionYears: 5,
      offlineClocking: true,
      offlineMaxSkewMinutes: 240,
      correctionMaxAgeDays: 60,
    };
    await updateOrgSettings(client, valid);
    await expect(
      updateOrgSettings(client, { ...valid, retentionYears: 4 }),
    ).rejects.toThrow();
    await expect(
      updateOrgSettings(client, { ...valid, offlineMaxSkewMinutes: 4321 }),
    ).rejects.toThrow();
    expect(calls).toEqual([
      {
        fn: "rpc_update_org_settings",
        args: {
          p_org: ID_A,
          p_retention_years: 5,
          p_offline_clocking: true,
          p_offline_max_skew_minutes: 240,
          p_correction_max_age_days: 60,
        },
      },
    ]);
  });
});

describe("modules", () => {
  it("maps a module switch and refuses unknown modules or big configs before calling", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await setOrgModule(client, {
      organizationId: ID_A,
      module: "overuren",
      enabled: true,
      config: { sector: "horeca" },
    });
    await expect(
      setOrgModule(client, {
        organizationId: ID_A,
        module: "ciao" as "student",
        enabled: true,
        config: {},
      }),
    ).rejects.toThrow();
    await expect(
      setOrgModule(client, {
        organizationId: ID_A,
        module: "student",
        enabled: true,
        config: { note: "x".repeat(8200) },
      }),
    ).rejects.toThrow();
    expect(calls).toEqual([
      {
        fn: "rpc_set_org_module",
        args: {
          p_org: ID_A,
          p_module: "overuren",
          p_enabled: true,
          p_config: { sector: "horeca" },
        },
      },
    ]);
  });

  it("maps employee module data and throws the database refusal", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await setEmployeeModuleData(client, {
      employeeId: ID_A,
      module: "interim",
      data: { agency_name: "Uitzend NV" },
    });
    expect(calls[0]).toEqual({
      fn: "rpc_set_employee_module_data",
      args: {
        p_employee_id: ID_A,
        p_module: "interim",
        p_data: { agency_name: "Uitzend NV" },
      },
    });

    const refused = fakeClient({
      data: null,
      error: { message: "module_disabled", code: "22023" },
    });
    await expect(
      setEmployeeModuleData(refused.client, {
        employeeId: ID_A,
        module: "student",
        data: {},
      }),
    ).rejects.toMatchObject({ name: "RpcError", message: "module_disabled" });
  });

  it("sends a work location only with a clock-in", async () => {
    const { client, calls } = fakeClient({ data: { id: ID_B }, error: null });
    await clock(client, {
      type: "clock_in",
      idempotencyKey: ID_A,
      siteId: ID_B,
      workLocation: "home",
    });
    await expect(
      clock(client, {
        type: "clock_out",
        idempotencyKey: ID_A,
        siteId: ID_B,
        workLocation: "home",
      }),
    ).rejects.toThrow();
    await expect(
      clock(client, {
        type: "clock_in",
        idempotencyKey: ID_A,
        siteId: ID_B,
        workLocation: "garden" as "home",
      }),
    ).rejects.toThrow();
    expect(calls).toEqual([
      {
        fn: "rpc_clock",
        args: {
          p_type: "clock_in",
          p_idempotency_key: ID_A,
          p_site_id: ID_B,
          p_work_location: "home",
        },
      },
    ]);
  });
});

describe("submitPilotRequest", () => {
  const base = {
    companyName: " Bakkerij Zon ",
    vatNumber: "BE0403019261",
    contactName: "Jo Peeters",
    email: " Jo@Example.TEST ",
    employeeRange: "10-49",
    sector: "horeca",
    consent: true,
    emailHash: HASH,
    ipHash: null,
  } as const;

  it("sends hashes as bytea and unset optional fields as null", async () => {
    const { client, calls } = fakeClient({ data: ID_A, error: null });
    await expect(submitPilotRequest(client, { ...base, phone: "  " })).resolves.toBe(
      ID_A,
    );
    expect(calls).toEqual([
      {
        fn: "rpc_submit_pilot_request",
        args: {
          p_company_name: "Bakkerij Zon",
          p_vat_number: "BE0403019261",
          p_contact_name: "Jo Peeters",
          p_email: "jo@example.test",
          p_phone: null,
          p_employee_range: "10-49",
          p_sector: "horeca",
          p_message: null,
          p_consent: true,
          p_email_hash: `\\x${HASH}`,
          p_ip_hash: null,
        },
      },
    ]);
  });

  it("reports a rate-limited request as null instead of failing", async () => {
    const { client } = fakeClient({ data: null, error: null });
    await expect(submitPilotRequest(client, base)).resolves.toBeNull();
  });

  it("refuses missing consent, an odd VAT format and an unknown sector", async () => {
    const { client, calls } = fakeClient({ data: ID_A, error: null });
    await expect(
      submitPilotRequest(client, { ...base, consent: false as unknown as true }),
    ).rejects.toThrow();
    await expect(
      submitPilotRequest(client, { ...base, vatNumber: "BE 0403.019.261" }),
    ).rejects.toThrow();
    await expect(
      submitPilotRequest(client, { ...base, sector: "piraten" as unknown as "horeca" }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("staff, employees, sites and invitations (ADR 012)", () => {
  it("createStaff trims, maps the arguments and returns the employee id", async () => {
    const { client, calls } = fakeClient({ data: ID_B, error: null });
    await expect(
      createStaff(client, {
        organizationId: ID_A,
        displayName: "  Schoonmaak Sofie ",
        employeeCode: " S-1 ",
        siteIds: [ID_B],
      }),
    ).resolves.toBe(ID_B);
    expect(calls).toEqual([
      {
        fn: "rpc_create_staff",
        args: {
          p_org: ID_A,
          p_display_name: "Schoonmaak Sofie",
          p_site_ids: [ID_B],
          p_employee_code: "S-1",
        },
      },
    ]);
  });

  it("createStaff passes a statute only when one is chosen", async () => {
    const { client, calls } = fakeClient({ data: ID_B, error: null });
    await createStaff(client, {
      organizationId: ID_A,
      displayName: "Sofie",
      siteIds: [ID_B],
      statute: "interim",
    });
    expect(calls[0]?.args).toMatchObject({ p_statute: "interim" });
    await expect(
      createStaff(client, {
        organizationId: ID_A,
        displayName: "Sofie",
        siteIds: [ID_B],
        statute: "wizard" as never,
      }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("setEmployeeStatute maps the arguments and refuses an unknown statute", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await setEmployeeStatute(client, { employeeId: ID_A, statute: "student" });
    expect(calls).toEqual([
      {
        fn: "rpc_set_employee_statute",
        args: { p_employee_id: ID_A, p_statute: "student" },
      },
    ]);
    await expect(
      setEmployeeStatute(client, { employeeId: ID_A, statute: "wizard" as never }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("setEmployeeStatute turns a refusal into an RpcError with the database code", async () => {
    const { client } = fakeClient({
      data: null,
      error: { message: "employee_left", code: "55000" },
    });
    await expect(
      setEmployeeStatute(client, { employeeId: ID_A, statute: "flexi" }),
    ).rejects.toMatchObject({
      name: "RpcError",
      message: "employee_left",
      code: "55000",
    });
  });

  it("changeMemberRole maps the arguments and never accepts owner", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await changeMemberRole(client, { employeeId: ID_A, role: "manager" });
    expect(calls).toEqual([
      {
        fn: "rpc_change_member_role",
        args: { p_employee_id: ID_A, p_role: "manager" },
      },
    ]);
    await expect(
      changeMemberRole(client, { employeeId: ID_A, role: "owner" as never }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("changeMemberRole turns a refusal into an RpcError with the database code", async () => {
    const { client } = fakeClient({
      data: null,
      error: { message: "self_change_not_allowed", code: "42501" },
    });
    await expect(
      changeMemberRole(client, { employeeId: ID_A, role: "employee" }),
    ).rejects.toMatchObject({
      name: "RpcError",
      message: "self_change_not_allowed",
      code: "42501",
    });
  });

  it("setManagerSites needs at least one distinct site", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await setManagerSites(client, { employeeId: ID_A, siteIds: [ID_B] });
    expect(calls).toEqual([
      {
        fn: "rpc_set_manager_sites",
        args: { p_employee_id: ID_A, p_site_ids: [ID_B] },
      },
    ]);
    await expect(
      setManagerSites(client, { employeeId: ID_A, siteIds: [] }),
    ).rejects.toThrow();
    await expect(
      setManagerSites(client, { employeeId: ID_A, siteIds: [ID_B, ID_B] }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("createStaff needs a name and at least one distinct site", async () => {
    const { client, calls } = fakeClient({ data: ID_B, error: null });
    const base = { organizationId: ID_A, displayName: "Sofie", siteIds: [ID_B] };
    await expect(createStaff(client, { ...base, siteIds: [] })).rejects.toThrow();
    await expect(
      createStaff(client, { ...base, siteIds: [ID_B, ID_B] }),
    ).rejects.toThrow();
    await expect(
      createStaff(client, { ...base, displayName: "   " }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("updateEmployee sends an empty code when there is none and allows no sites", async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    await updateEmployee(client, {
      employeeId: ID_A,
      displayName: " Nieuwe naam ",
      siteIds: [],
    });
    expect(calls).toEqual([
      {
        fn: "rpc_update_employee",
        args: {
          p_employee_id: ID_A,
          p_display_name: "Nieuwe naam",
          p_employee_code: "",
          p_site_ids: [],
        },
      },
    ]);
  });

  it("updateEmployee turns a refusal into an RpcError with the database code", async () => {
    const { client } = fakeClient({
      data: null,
      error: { message: "employee_left", code: "55000" },
    });
    await expect(
      updateEmployee(client, { employeeId: ID_A, displayName: "X", siteIds: [ID_B] }),
    ).rejects.toMatchObject({
      name: "RpcError",
      message: "employee_left",
      code: "55000",
    });
  });

  it("createSite and updateSite map their arguments", async () => {
    const created = fakeClient({ data: ID_B, error: null });
    await expect(
      createSite(created.client, { organizationId: ID_A, name: " Magazijn " }),
    ).resolves.toBe(ID_B);
    expect(created.calls[0]).toEqual({
      fn: "rpc_create_site",
      args: { p_org: ID_A, p_name: "Magazijn" },
    });

    const updated = fakeClient({ data: null, error: null });
    await updateSite(updated.client, { siteId: ID_A, name: "Winkel", active: false });
    expect(updated.calls[0]).toEqual({
      fn: "rpc_update_site",
      args: { p_site_id: ID_A, p_name: "Winkel", p_active: false },
    });
    await expect(
      updateSite(updated.client, { siteId: ID_A, name: "Winkel" } as never),
    ).rejects.toThrow();
  });

  it("resendInvitation returns the e-mail and surfaces the cooldown", async () => {
    const ok = fakeClient({ data: "iemand@example.test", error: null });
    await expect(resendInvitation(ok.client, { id: ID_A })).resolves.toBe(
      "iemand@example.test",
    );
    expect(ok.calls[0]).toEqual({ fn: "rpc_resend_invitation", args: { p_id: ID_A } });

    const soon = fakeClient({
      data: null,
      error: { message: "resend_too_soon", code: "54000" },
    });
    await expect(resendInvitation(soon.client, { id: ID_A })).rejects.toMatchObject({
      message: "resend_too_soon",
    });
  });

  it("invitedAuthUserId returns null instead of failing on no user", async () => {
    const none = fakeClient({ data: null, error: null });
    await expect(
      invitedAuthUserId(none.client, { invitationId: ID_A }),
    ).resolves.toBeNull();
    expect(none.calls).toEqual([
      { fn: "rpc_invited_auth_user_id", args: { p_invitation_id: ID_A } },
    ]);

    const found = fakeClient({ data: ID_B, error: null });
    await expect(invitedAuthUserId(found.client, { invitationId: ID_A })).resolves.toBe(
      ID_B,
    );
  });

  it("confirmInvitationResent, accept and decline map their arguments", async () => {
    const { client, calls } = fakeClient({ data: ID_B, error: null });
    await confirmInvitationResent(client, { id: ID_A });
    await expect(acceptInvitation(client, { invitationId: ID_A })).resolves.toBe(ID_B);
    await declineInvitation(client, { invitationId: ID_A });
    expect(calls).toEqual([
      { fn: "rpc_confirm_invitation_resent", args: { p_id: ID_A } },
      { fn: "rpc_accept_invitation", args: { p_invitation_id: ID_A } },
      { fn: "rpc_decline_invitation", args: { p_invitation_id: ID_A } },
    ]);
    await expect(acceptInvitation(client, { invitationId: "nope" })).rejects.toThrow();
  });

  it("a refused decline is an RpcError", async () => {
    const { client } = fakeClient({
      data: null,
      error: { message: "invitation_not_open", code: "55000" },
    });
    await expect(
      declineInvitation(client, { invitationId: ID_A }),
    ).rejects.toMatchObject({
      message: "invitation_not_open",
    });
  });

  it("managerCorrectionAuthors maps the rows and refuses more than 20 ids", async () => {
    const { client, calls } = fakeClient({
      data: [
        { correction_id: ID_A, author_name: "Mia Manager" },
        { correction_id: ID_B, author_name: null },
      ],
      error: null,
    });
    await expect(
      managerCorrectionAuthors(client, { ids: [ID_A, ID_B] }),
    ).resolves.toEqual([
      { correctionId: ID_A, authorName: "Mia Manager" },
      { correctionId: ID_B, authorName: null },
    ]);
    expect(calls[0]).toEqual({
      fn: "rpc_manager_correction_authors",
      args: { p_ids: [ID_A, ID_B] },
    });
    await expect(
      managerCorrectionAuthors(client, { ids: Array.from({ length: 21 }, () => ID_A) }),
    ).rejects.toThrow();
  });

  it("schedulesFor sends one call for many employees and maps the rows", async () => {
    const calls: Call[] = [];
    const builder = {
      order: () => builder,
      range: () =>
        Promise.resolve({
          data: [
            {
              employee_id: ID_A,
              day: "2027-03-22",
              start_at: "2027-03-22T07:00:00+00:00",
              end_at: "2027-03-22T15:00:00+00:00",
            },
          ],
          error: null,
        }),
    };
    const client = {
      rpc: (fn: string, args: unknown) => {
        calls.push({ fn, args });
        return builder;
      },
    } as unknown as CloxaClient;
    await expect(
      schedulesFor(client, {
        organizationId: ID_B,
        employeeIds: [ID_A],
        from: "2027-03-22",
        to: "2027-03-28",
      }),
    ).resolves.toEqual([
      {
        employeeId: ID_A,
        day: "2027-03-22",
        startAt: "2027-03-22T07:00:00+00:00",
        endAt: "2027-03-22T15:00:00+00:00",
      },
    ]);
    expect(calls[0]).toEqual({
      fn: "rpc_schedules_for",
      args: {
        p_organization_id: ID_B,
        p_employee_ids: [ID_A],
        p_from: "2027-03-22",
        p_to: "2027-03-28",
      },
    });
  });

  it("schedulesFor reads every page of a plan of more than 1000 rows", async () => {
    const { client, orders, ranges } = pagedClient(2500);
    const rows = await weekFor(client);
    expect(rows.map((row) => row.startAt)).toEqual(
      Array.from({ length: 2500 }, (_, at) => `row-${at}`),
    );
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
    expect(orders.slice(0, 3)).toEqual(["employee_id", "start_at", "end_at"]);
  });

  it("schedulesFor asks once more after a page of exactly 1000", async () => {
    const { client, ranges } = pagedClient(1000);
    await expect(weekFor(client)).resolves.toHaveLength(1000);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("schedulesFor throws when a later page is refused, never a partial plan", async () => {
    const { client } = pagedClient(1500, 1000);
    await expect(weekFor(client)).rejects.toMatchObject({
      name: "RpcError",
      message: "boom",
      code: "57014",
    });
  });

  it("schedulesFor refuses more than 500 ids and ranges over 93 days", async () => {
    const { client } = fakeClient({ data: [], error: null });
    await expect(
      schedulesFor(client, {
        organizationId: ID_B,
        employeeIds: Array.from({ length: 501 }, () => ID_A),
        from: "2027-03-22",
        to: "2027-03-28",
      }),
    ).rejects.toThrow();
    await expect(
      schedulesFor(client, {
        organizationId: ID_B,
        employeeIds: [ID_A],
        from: "2027-01-01",
        to: "2027-04-04",
      }),
    ).rejects.toThrow();
  });

  it("lastClockEvents maps the rows", async () => {
    const { client, calls } = fakeClient({
      data: [{ employee_id: ID_A, occurred_at: "2027-03-22T07:00:00+00:00" }],
      error: null,
    });
    await expect(
      lastClockEvents(client, {
        organizationId: ID_B,
        employeeIds: [ID_A],
        since: "2027-03-08T00:00:00Z",
      }),
    ).resolves.toEqual([{ employeeId: ID_A, occurredAt: "2027-03-22T07:00:00+00:00" }]);
    expect(calls[0]).toEqual({
      fn: "rpc_last_clock_events",
      args: {
        p_organization_id: ID_B,
        p_employee_ids: [ID_A],
        p_since: "2027-03-08T00:00:00Z",
      },
    });
  });

  it("myPendingInvitations returns the rows", async () => {
    const rows = [
      {
        invitation_id: ID_A,
        organization_name: "Bakkerij",
        role: "employee",
        expires_at: "x",
      },
    ];
    const { client, calls } = fakeClient({ data: rows, error: null });
    await expect(myPendingInvitations(client)).resolves.toEqual(rows);
    expect(calls[0]?.fn).toBe("rpc_my_pending_invitations");
  });

  it("adminMfaResetInfo normalizes the e-mail and returns null for no login", async () => {
    const none = fakeClient({ data: [], error: null });
    await expect(
      adminMfaResetInfo(none.client, { email: " Iemand@Example.TEST " }),
    ).resolves.toBeNull();
    expect(none.calls[0]).toEqual({
      fn: "rpc_admin_mfa_reset_info",
      args: { p_email: "iemand@example.test" },
    });

    const row = { user_id: ID_A, factor_count: 2, roles: ["owner"] };
    const found = fakeClient({ data: [row], error: null });
    await expect(
      adminMfaResetInfo(found.client, { email: "a@b.test" }),
    ).resolves.toEqual(row);
  });

  it("adminResetMfa returns the counts of the one transaction", async () => {
    const row = { factors_removed: 2, sessions_revoked: 3, audited_orgs: 1 };
    const { client, calls } = fakeClient({ data: [row], error: null });
    await expect(adminResetMfa(client, { userId: ID_A })).resolves.toEqual(row);
    expect(calls[0]).toEqual({ fn: "rpc_admin_reset_mfa", args: { p_user_id: ID_A } });
    await expect(adminResetMfa(client, { userId: "nope" })).rejects.toThrow();
  });
});

describe("exportCorrections", () => {
  const window = {
    windowStart: "2026-08-31T22:00:00.000Z",
    windowEnd: "2026-09-04T22:00:00.000Z",
  };

  it("passes the window and the site scope as the RPC's arguments", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await expect(
      exportCorrections(client, { organizationId: ID_A, siteIds: [ID_B], ...window }),
    ).resolves.toEqual([]);
    expect(calls).toEqual([
      {
        fn: "rpc_export_corrections",
        args: {
          p_org: ID_A,
          p_window_start: window.windowStart,
          p_window_end: window.windowEnd,
          p_site_ids: [ID_B],
        },
      },
    ]);
  });

  it("sends a null site list for the whole organization and an explicit cap", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await exportCorrections(client, {
      organizationId: ID_A,
      siteIds: null,
      max: 1,
      ...window,
    });
    expect(calls[0]?.args).toMatchObject({ p_site_ids: null, p_max: 1 });
  });

  it("passes the cut-off along", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await exportCorrections(client, {
      organizationId: ID_A,
      siteIds: null,
      cutoff: "2026-10-01T08:00:00.000Z",
      ...window,
    });
    expect(calls[0]?.args).toMatchObject({ p_cutoff: "2026-10-01T08:00:00.000Z" });
  });

  it("refuses a backwards window, an empty site list and a cap above 5000", () => {
    const base = { organizationId: ID_A, siteIds: null, ...window };
    expect(() =>
      exportCorrectionsInput.parse({ ...base, windowEnd: window.windowStart }),
    ).toThrow();
    expect(() => exportCorrectionsInput.parse({ ...base, siteIds: [] })).toThrow();
    expect(() => exportCorrectionsInput.parse({ ...base, max: 5001 })).toThrow();
  });

  it("throws the database's refusal", async () => {
    const { client } = fakeClient({
      data: null,
      error: { message: "too_many_corrections", code: "54000" },
    });
    await expect(
      exportCorrections(client, { organizationId: ID_A, siteIds: null, ...window }),
    ).rejects.toMatchObject({ name: "RpcError", message: "too_many_corrections" });
  });
});

describe("recordExportDownloadInput", () => {
  it("knows the two v2 files and nothing else", () => {
    for (const format of ["csv", "json", "corrections_csv", "manifest"]) {
      expect(
        recordExportDownloadInput.parse({
          organizationId: ID_A,
          exportId: ID_B,
          format,
        }),
      ).toMatchObject({ format });
    }
    expect(() =>
      recordExportDownloadInput.parse({
        organizationId: ID_A,
        exportId: ID_B,
        format: "pdf",
      }),
    ).toThrow();
  });
});
