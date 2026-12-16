import { describe, expect, it } from "vitest";

import { statusForEmployee } from "./status";

describe("statusForEmployee", () => {
  const rows = [
    { employee_id: "e-1", state: "working" },
    { employee_id: "e-2", state: "off" },
  ];

  it("picks the row of the current employee, not the first row", () => {
    expect(statusForEmployee(rows, "e-2")?.state).toBe("off");
    expect(statusForEmployee(rows, "e-1")?.state).toBe("working");
  });

  it("returns undefined when the employee has no row", () => {
    expect(statusForEmployee(rows, "e-3")).toBeUndefined();
    expect(statusForEmployee([], "e-1")).toBeUndefined();
  });
});
