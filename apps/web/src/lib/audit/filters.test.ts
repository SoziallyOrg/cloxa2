import { describe, expect, it } from "vitest";

import { parseAuditFilters } from "./filters";

describe("parseAuditFilters", () => {
  it("returns every-field-null for an empty query", () => {
    expect(parseAuditFilters({})).toEqual({
      from: null,
      to: null,
      category: null,
      actor: null,
      cursor: null,
    });
  });

  it("parses valid values", () => {
    expect(
      parseAuditFilters({
        from: "2026-01-01",
        to: "2026-01-31",
        category: "kiosk",
        actor: " 0B0A6D2C-6C3B-4A3D-9C5E-2E8F5B7A1D10 ",
        cursor: "abc123",
      }),
    ).toEqual({
      from: "2026-01-01",
      to: "2026-01-31",
      category: "kiosk",
      actor: "0b0a6d2c-6c3b-4a3d-9c5e-2e8f5b7a1d10",
      cursor: "abc123",
    });
  });

  it("swaps from/to when reversed", () => {
    expect(parseAuditFilters({ from: "2026-01-31", to: "2026-01-01" })).toMatchObject({
      from: "2026-01-01",
      to: "2026-01-31",
    });
  });

  it("takes the first value when a param repeats", () => {
    expect(
      parseAuditFilters({
        actor: [
          "0b0a6d2c-6c3b-4a3d-9c5e-2e8f5b7a1d10",
          "5f2c9e41-7d3a-4b86-8a10-3c9d4e6f7a21",
        ],
      }),
    ).toMatchObject({
      actor: "0b0a6d2c-6c3b-4a3d-9c5e-2e8f5b7a1d10",
    });
  });

  it("drops an invalid date rather than failing the whole filter set", () => {
    expect(
      parseAuditFilters({
        from: "not-a-date",
        actor: "0b0a6d2c-6c3b-4a3d-9c5e-2e8f5b7a1d10",
      }),
    ).toEqual({
      from: null,
      to: null,
      category: null,
      actor: "0b0a6d2c-6c3b-4a3d-9c5e-2e8f5b7a1d10",
      cursor: null,
    });
  });

  it("drops an unknown category", () => {
    expect(parseAuditFilters({ category: "not_a_category" })).toMatchObject({
      category: null,
    });
  });

  it("drops an actor that is not an id (names must never be filter values)", () => {
    expect(parseAuditFilters({ actor: "" })).toMatchObject({ actor: null });
    expect(parseAuditFilters({ actor: "Olivia" })).toMatchObject({ actor: null });
    expect(parseAuditFilters({ actor: "a".repeat(101) })).toMatchObject({
      actor: null,
    });
  });
});
