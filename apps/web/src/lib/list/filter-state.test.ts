import { describe, expect, it } from "vitest";

import {
  activeCount,
  listHref,
  nextCount,
  pageLimit,
  parseListParams,
  patchValues,
  type ListSpec,
} from "./filter-state";

const SITE = "6f1c2f0e-1d8b-4a52-9c63-0a8f4b0f9d11";

const spec = {
  toon: { kind: "enum", values: ["actief", "uitgenodigd"], fallback: "actief" },
  site: { kind: "id" },
  from: { kind: "date" },
  to: { kind: "date" },
  sort: { kind: "enum", values: ["naam", "klok"], fallback: "naam" },
  meer: { kind: "count", max: 5 },
} as const satisfies ListSpec;

describe("parseListParams", () => {
  it("reads valid values and defaults the rest", () => {
    const values = parseListParams(spec, { site: SITE.toUpperCase(), sort: "klok" });
    expect(values).toMatchObject({
      toon: "actief",
      site: SITE,
      sort: "klok",
      from: null,
    });
  });

  it("drops junk per field instead of failing", () => {
    const values = parseListParams(spec, {
      toon: "alles",
      site: "Anna Janssens",
      from: "gisteren",
      to: "2026-13-45",
      sort: "naam; drop table",
      meer: "999",
    });
    expect(values).toEqual({
      toon: "actief",
      site: null,
      from: null,
      to: null,
      sort: "naam",
      meer: null,
    });
  });

  it("takes only days that exist", () => {
    expect(parseListParams(spec, { from: "2028-02-29" }).from).toBe("2028-02-29");
    expect(parseListParams(spec, { from: "2026-02-30" }).from).toBeNull();
    expect(parseListParams(spec, { from: "2026-02-28T10:00" }).from).toBeNull();
  });

  it("never accepts free text: unknown keys are ignored and ids must be uuids", () => {
    const values = parseListParams(spec, {
      q: "anna@example.com",
      zoek: "Jan",
      site: "jan.peeters@example.com",
    });
    expect(Object.keys(values).sort()).toEqual(
      ["from", "meer", "site", "sort", "to", "toon"].sort(),
    );
    expect(Object.values(values).join(" ")).not.toMatch(/anna|jan|example/);
  });

  it("takes the first of repeated values and swaps a reversed range", () => {
    const values = parseListParams(spec, {
      site: [SITE, "x"],
      from: "2026-12-10",
      to: "2026-12-01",
    });
    expect(values.site).toBe(SITE);
    expect(values).toMatchObject({ from: "2026-12-01", to: "2026-12-10" });
  });

  it("accepts a paging count only inside 2..max", () => {
    expect(parseListParams(spec, { meer: "3" }).meer).toBe("3");
    expect(parseListParams(spec, { meer: "1" }).meer).toBeNull();
    expect(parseListParams(spec, { meer: "6" }).meer).toBeNull();
    expect(parseListParams(spec, { meer: "2abc" }).meer).toBeNull();
  });
});

describe("listHref", () => {
  const values = parseListParams(spec, { site: SITE, meer: "3" });

  it("leaves defaults out", () => {
    expect(listHref("/manage/team", spec, parseListParams(spec, {}))).toBe(
      "/manage/team",
    );
  });

  it("applies a patch and resets paging when a filter changes", () => {
    expect(listHref("/manage/team", spec, values, { sort: "klok" })).toBe(
      `/manage/team?site=${SITE}&sort=klok`,
    );
  });

  it("keeps paging when only the paging changes", () => {
    expect(listHref("/x", spec, values, { meer: "4" })).toBe(`/x?site=${SITE}&meer=4`);
  });

  it("clears a value with null and re-validates the patch", () => {
    expect(listHref("/x", spec, values, { site: null })).toBe("/x");
    expect(listHref("/x", spec, values, { site: "Anna" })).toBe("/x");
  });

  it("carries the validated keep values first", () => {
    expect(listHref("/w", spec, values, {}, { week: "2026-W50" })).toBe(
      `/w?week=2026-W50&site=${SITE}&meer=3`,
    );
  });
});

describe("patchValues", () => {
  const values = parseListParams(spec, { site: SITE, sort: "klok", meer: "3" });

  it("shows a choice next to what was already chosen, and starts at page one", () => {
    expect(patchValues(spec, values, { toon: "uitgenodigd" })).toMatchObject({
      toon: "uitgenodigd",
      site: SITE,
      sort: "klok",
      meer: null,
    });
  });

  it("keeps the page when only the page changes, and clears with null", () => {
    expect(patchValues(spec, values, { meer: "4" }).meer).toBe("4");
    expect(patchValues(spec, values, { site: null }).site).toBeNull();
  });

  it("checks what the browser sends: junk falls back to the default", () => {
    expect(
      patchValues(spec, values, { toon: "alles", site: "Anna Janssens", q: "anna" }),
    ).toEqual({
      toon: "actief",
      site: null,
      from: null,
      to: null,
      sort: "klok",
      meer: null,
    });
  });
});

describe("activeCount, pageLimit, nextCount", () => {
  it("counts only non-default values of the given keys", () => {
    const values = parseListParams(spec, { site: SITE, sort: "klok", toon: "actief" });
    expect(activeCount(spec, values, ["site", "from", "toon"])).toBe(1);
    expect(activeCount(spec, values, ["sort"])).toBe(1);
  });

  it("reads one row more than a page to know there is a next one", () => {
    expect(pageLimit(null, 30)).toBe(31);
    expect(pageLimit("3", 30)).toBe(91);
  });

  it("stops at the ceiling", () => {
    expect(nextCount(null, 5)).toBe("2");
    expect(nextCount("5", 5)).toBeNull();
  });
});
