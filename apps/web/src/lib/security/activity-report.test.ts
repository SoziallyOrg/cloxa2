import { describe, expect, it, vi } from "vitest";

import { createActivityReporter, REPORT_EVERY_MS } from "./activity-report";

const press = { isTrusted: true };

describe("createActivityReporter", () => {
  it("reports the first press, then at most once per interval", () => {
    let now = 1_000;
    const send = vi.fn(async () => true);
    const report = createActivityReporter(send, () => now);
    report(press);
    now += REPORT_EVERY_MS - 1;
    report(press);
    expect(send).toHaveBeenCalledTimes(1);
    now += 1;
    report(press);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("ignores what a script does", () => {
    const send = vi.fn(async () => true);
    createActivityReporter(send)({ isTrusted: false });
    expect(send).not.toHaveBeenCalled();
  });

  it("tries again at the next press when a report did not get through", async () => {
    const send = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const report = createActivityReporter(send, () => 1_000);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      report(press);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(send).toHaveBeenCalledTimes(3);
  });
});
