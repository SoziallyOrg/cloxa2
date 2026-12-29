import { describe, expect, it } from "vitest";

import { kioskErrorView } from "./errors";
import { ACTION_TIMEOUT_MS } from "./action-error";
import type { KioskDay } from "./day";
import {
  BUSY_RETURN_MS,
  DONE_FORGOTTEN_RETURN_MS,
  DONE_RETURN_MS,
  firstName,
  IDLE_PHASE,
  INACTIVITY_RETURN_MS,
  kioskReducer,
  returnDelayMs,
  type KioskClockType,
  type KioskEvent,
  type KioskPhase,
} from "./machine";

const JAN = { id: "e1", name: "Jan Janssens", hasPin: true };

function run(events: readonly KioskEvent[], from: KioskPhase = IDLE_PHASE): KioskPhase {
  return events.reduce(kioskReducer, from);
}

describe("kiosk state machine", () => {
  it("goes idle → pin → action → done → back to idle after the timeout", () => {
    const pin = run([{ type: "select", person: JAN }]);
    expect(pin).toEqual({ kind: "pin", person: JAN, busy: false, error: null });
    expect(returnDelayMs(pin)).toBe(INACTIVITY_RETURN_MS);

    const checking = kioskReducer(pin, { type: "submitPin" });
    expect(checking).toMatchObject({ kind: "pin", busy: true });

    const action = kioskReducer(checking, {
      type: "statusOk",
      employeeId: JAN.id,
      pin: "2580",
      state: "off",
      day: null,
    });
    expect(action).toEqual({
      kind: "action",
      person: JAN,
      pin: "2580",
      state: "off",
      day: null,
      busy: false,
      error: null,
    });
    expect(returnDelayMs(action)).toBe(INACTIVITY_RETURN_MS);

    const done = run(
      [
        { type: "submitAction" },
        { type: "clockOk", employeeId: JAN.id, clockType: "clock_in", time: "08:02" },
      ],
      action,
    );
    expect(done).toEqual({
      kind: "done",
      person: JAN,
      clockType: "clock_in",
      time: "08:02",
      forgotten: false,
    });
    expect(returnDelayMs(done)).toBe(DONE_RETURN_MS);

    const back = kioskReducer(done, { type: "timeout" });
    expect(back).toEqual(IDLE_PHASE);
    expect(returnDelayMs(back)).toBeNull();
  });

  it("gives time to read what to do after a forgotten stop, and only then", () => {
    const day: KioskDay = {
      since: 1,
      startedAt: null,
      stoppedAt: null,
      breakMs: 0,
      onBreak: false,
      workedMs: 0,
      weekMs: 0,
      weekDays: 0,
      notice: { kind: "forgotten", since: 1 },
    };
    const after = (clockType: KioskClockType) =>
      run([
        { type: "select", person: JAN },
        { type: "submitPin" },
        { type: "statusOk", employeeId: JAN.id, pin: "2580", state: "working", day },
        { type: "submitAction" },
        { type: "clockOk", employeeId: JAN.id, clockType, time: "08:02" },
      ]);
    expect(after("clock_out")).toMatchObject({ kind: "done", forgotten: true });
    expect(returnDelayMs(after("clock_out"))).toBe(DONE_FORGOTTEN_RETURN_MS);
    expect(returnDelayMs(after("break_start"))).toBe(DONE_RETURN_MS);
  });

  it("forgets the PIN when the action screen times out", () => {
    const action = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      {
        type: "statusOk",
        employeeId: JAN.id,
        pin: "2580",
        state: "working",
        day: null,
      },
      { type: "timeout" },
    ]);
    expect(action).toEqual(IDLE_PHASE);
  });

  it("stays on the PIN pad with the error after a wrong PIN", () => {
    const error = kioskErrorView("pin_invalid", 2);
    const phase = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "failed", employeeId: JAN.id, error },
    ]);
    expect(phase).toEqual({ kind: "pin", person: JAN, busy: false, error });
    expect(kioskReducer(phase, { type: "submitPin" })).toMatchObject({ error: null });
  });

  it("asks for the PIN again when the clock call is refused for the PIN", () => {
    const locked = kioskErrorView("pin_locked");
    const phase = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "statusOk", employeeId: JAN.id, pin: "2580", state: "off", day: null },
      { type: "submitAction" },
      { type: "failed", employeeId: JAN.id, error: locked },
    ]);
    expect(phase).toEqual({ kind: "pin", person: JAN, busy: false, error: locked });
  });

  it("keeps the action screen for a transition error", () => {
    const error = kioskErrorView("invalid_transition");
    const phase = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "statusOk", employeeId: JAN.id, pin: "2580", state: "off", day: null },
      { type: "submitAction" },
      { type: "failed", employeeId: JAN.id, error },
    ]);
    expect(phase).toMatchObject({ kind: "action", busy: false, error });
  });

  it("returns to idle when the tablet turns out to be unpaired", () => {
    const phase = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "failed", employeeId: JAN.id, error: kioskErrorView("device_unknown") },
    ]);
    expect(phase).toEqual(IDLE_PHASE);
  });

  it("ignores events that do not fit the current screen", () => {
    expect(kioskReducer(IDLE_PHASE, { type: "submitPin" })).toBe(IDLE_PHASE);
    expect(
      kioskReducer(IDLE_PHASE, {
        type: "clockOk",
        employeeId: JAN.id,
        clockType: "clock_in",
        time: "08:00",
      }),
    ).toBe(IDLE_PHASE);
    const pin = run([{ type: "select", person: JAN }]);
    expect(kioskReducer(pin, { type: "select", person: { ...JAN, id: "e2" } })).toBe(
      pin,
    );
  });

  it("waits for the answer while busy, but only up to the cap", () => {
    const checking = run([{ type: "select", person: JAN }, { type: "submitPin" }]);
    expect(returnDelayMs(checking)).toBe(BUSY_RETURN_MS);
    // The call gives up first and shows "no connection"; the cap is a safety net.
    expect(BUSY_RETURN_MS).toBeGreaterThan(ACTION_TIMEOUT_MS);

    const clocking = run(
      [
        { type: "statusOk", employeeId: JAN.id, pin: "2580", state: "off", day: null },
        { type: "submitAction" },
      ],
      checking,
    );
    expect(returnDelayMs(clocking)).toBe(BUSY_RETURN_MS);
    // Timeout while busy: back to the tiles, the PIN is gone.
    expect(kioskReducer(clocking, { type: "timeout" })).toEqual(IDLE_PHASE);
  });

  it("keeps the action screen with a network error after a timed-out clock call", () => {
    const network = kioskErrorView("network");
    const phase = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "statusOk", employeeId: JAN.id, pin: "2580", state: "off", day: null },
      { type: "submitAction" },
      { type: "failed", employeeId: JAN.id, error: network },
    ]);
    expect(phase).toMatchObject({ kind: "action", busy: false, error: network });
    expect(returnDelayMs(phase)).toBe(INACTIVITY_RETURN_MS);
  });

  it("ignores a late clockOk after the screen timed out", () => {
    // The event may be recorded server-side; the tablet just does not confirm
    // it. The next PIN check shows the real status.
    const timedOut = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "statusOk", employeeId: JAN.id, pin: "2580", state: "off", day: null },
      { type: "submitAction" },
      { type: "timeout" },
    ]);
    expect(
      kioskReducer(timedOut, {
        type: "clockOk",
        employeeId: JAN.id,
        clockType: "clock_in",
        time: "08:02",
      }),
    ).toBe(timedOut);
  });

  it("never shows one person's late answer on the next person's screen", () => {
    const els = { id: "e2", name: "Els Peeters", hasPin: true };
    const elsChecking = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "back" },
      { type: "select", person: els },
      { type: "submitPin" },
    ]);
    expect(
      kioskReducer(elsChecking, {
        type: "statusOk",
        employeeId: JAN.id,
        pin: "2580",
        state: "working",
        day: null,
      }),
    ).toBe(elsChecking);
    expect(
      kioskReducer(elsChecking, {
        type: "failed",
        employeeId: JAN.id,
        error: kioskErrorView("pin_invalid"),
      }),
    ).toBe(elsChecking);
  });

  it("ignores an answer when nothing is pending", () => {
    const action = run([
      { type: "select", person: JAN },
      { type: "submitPin" },
      { type: "statusOk", employeeId: JAN.id, pin: "2580", state: "off", day: null },
    ]);
    expect(
      kioskReducer(action, {
        type: "clockOk",
        employeeId: JAN.id,
        clockType: "clock_in",
        time: "08:02",
      }),
    ).toBe(action);
  });

  it("greets by first name", () => {
    expect(firstName(" Jan  Janssens ")).toBe("Jan");
    expect(firstName("Els")).toBe("Els");
  });
});
