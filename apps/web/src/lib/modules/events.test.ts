import { describe, expect, it } from "vitest";

import { clockEventFromRow } from "./events";

const base = {
  employee_id: "emp-1",
  site_id: "site-1",
  source: "app",
  supersedes_event_id: null,
  correction_id: null,
};

describe("clockEventFromRow", () => {
  it("keeps the device time of an offline event that was stored at sync time", () => {
    expect(
      clockEventFromRow({
        ...base,
        id: "e1",
        type: "clock_out",
        occurred_at: "2026-09-28T20:00:00Z",
        offline: true,
        server_at: "2026-09-28T20:00:00Z",
        client_captured_at: "2026-09-28T15:00:00Z",
      }),
    ).toMatchObject({
      occurredAt: Date.parse("2026-09-28T20:00:00Z"),
      offline: true,
      serverAt: Date.parse("2026-09-28T20:00:00Z"),
      capturedAt: Date.parse("2026-09-28T15:00:00Z"),
    });
  });

  it("leaves the device time out for live events", () => {
    const event = clockEventFromRow({
      ...base,
      id: "e2",
      type: "clock_in",
      occurred_at: "2026-09-28T06:00:00Z",
      server_at: "2026-09-28T06:00:00Z",
      client_captured_at: "2026-09-28T05:59:58Z",
    });
    expect(event).not.toHaveProperty("capturedAt");
    expect(event).not.toHaveProperty("serverAt");
  });
});
