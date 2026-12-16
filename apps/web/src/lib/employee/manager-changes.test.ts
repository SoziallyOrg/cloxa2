import { describe, expect, it } from "vitest";

import {
  objectionHref,
  objectionReason,
  parseObjectionId,
  seenUpTo,
  selectUnseenManagerChanges,
  type ManagerChange,
} from "./manager-changes";

const ID = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a01";

function change(id: string, decidedAt: string): ManagerChange {
  return {
    id,
    decidedAt,
    authorName: "Mia Manager",
    dayLabel: "di 29 sep",
    dayKey: "2026-09-29",
    reason: "Vergeten uit te klokken",
    changes: [],
  };
}

describe("selectUnseenManagerChanges", () => {
  const a = change("a", "2026-12-01T10:00:00Z");
  const b = change("b", "2026-12-03T10:00:00Z");
  const c = change("c", "2026-12-02T10:00:00Z");

  it("shows everything on a device that has seen nothing, newest first", () => {
    const result = selectUnseenManagerChanges([a, b, c], null, 5);
    expect(result.shown.map((item) => item.id)).toEqual(["b", "c", "a"]);
    expect(result.more).toBe(0);
  });

  it("keeps only the changes decided after the seen marker", () => {
    const result = selectUnseenManagerChanges([a, b, c], "2026-12-02T10:00:00Z");
    expect(result.shown.map((item) => item.id)).toEqual(["b"]);
  });

  it("shows nothing when everything was seen", () => {
    const result = selectUnseenManagerChanges([a, b, c], "2026-12-03T10:00:00Z");
    expect(result).toEqual({ shown: [], more: 0 });
  });

  it("shows only the newest card and counts the rest", () => {
    const many = ["1", "2", "3", "4", "5"].map((id) =>
      change(id, `2026-12-0${id}T10:00:00Z`),
    );
    const result = selectUnseenManagerChanges(many, null);
    expect(result.shown.map((item) => item.id)).toEqual(["5"]);
    expect(result.more).toBe(4);
  });

  it("does not change its input", () => {
    const input = [a, b];
    selectUnseenManagerChanges(input, null);
    expect(input.map((item) => item.id)).toEqual(["a", "b"]);
  });
});

describe("seenUpTo", () => {
  it("is the newest shown change, or null for none", () => {
    expect(
      seenUpTo([
        change("a", "2026-12-01T10:00:00Z"),
        change("b", "2026-12-03T10:00:00Z"),
      ]),
    ).toBe("2026-12-03T10:00:00Z");
    expect(seenUpTo([])).toBeNull();
  });
});

describe("objectionHref", () => {
  it("opens the new question on the day, tied to the change", () => {
    expect(objectionHref({ id: ID, dayKey: "2026-09-29" })).toBe(
      `/app/vragen/nieuw?datum=2026-09-29&n=${ID}`,
    );
  });

  it("leaves the day out when unknown and drops a malformed id", () => {
    expect(objectionHref({ id: ID, dayKey: null })).toBe(`/app/vragen/nieuw?n=${ID}`);
    expect(objectionHref({ id: "x", dayKey: "morgen" })).toBe("/app/vragen/nieuw");
  });
});

describe("parseObjectionId", () => {
  it("accepts one uuid, lower-cased, and nothing else", () => {
    expect(parseObjectionId(ID.toUpperCase())).toBe(ID);
    expect(parseObjectionId([ID, "x"])).toBe(ID);
    expect(parseObjectionId("niet-een-uuid")).toBeNull();
    expect(parseObjectionId(undefined)).toBeNull();
  });
});

describe("objectionReason", () => {
  it("names the day, never the manager", () => {
    expect(objectionReason({ dayLabel: "di 29 sep" })).toBe(
      "Klopt niet: de aanpassing van di 29 sep.",
    );
  });

  it("falls back to a text without a day", () => {
    expect(objectionReason({ dayLabel: null })).toBe(
      "Klopt niet: de aanpassing van mijn uren.",
    );
  });
});
