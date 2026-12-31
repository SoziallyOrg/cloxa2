import { describe, expect, it } from "vitest";

import type { SchedulePattern } from "@cloxa/db";

import { formStateToPattern, patternToFormState } from "./form-state";
import { EMPTY_SCHEDULE_FORM_STATE } from "./types";

describe("patternToFormState", () => {
  it("returns the empty state for null", () => {
    expect(patternToFormState(null)).toEqual(EMPTY_SCHEDULE_FORM_STATE);
  });

  it("fills only the days present in the pattern", () => {
    const pattern = {
      mon: [{ start: "08:00", end: "12:00" }],
      wed: [{ start: "09:00", end: "13:00" }],
    } as SchedulePattern;
    const form = patternToFormState(pattern);
    expect(form.mon).toEqual([{ start: "08:00", end: "12:00" }]);
    expect(form.wed).toEqual([{ start: "09:00", end: "13:00" }]);
    expect(form.tue).toEqual([]);
    expect(form.sun).toEqual([]);
  });

  it("shows a stored 24:00 end as 00:00, the input control's own midnight", () => {
    const pattern = { fri: [{ start: "22:00", end: "24:00" }] } as SchedulePattern;
    expect(patternToFormState(pattern).fri).toEqual([{ start: "22:00", end: "00:00" }]);
  });
});

describe("formStateToPattern", () => {
  it("omits days without blocks", () => {
    const pattern = formStateToPattern({
      ...EMPTY_SCHEDULE_FORM_STATE,
      mon: [{ start: "08:00", end: "12:00" }],
    });
    expect(pattern).toEqual({ mon: [{ start: "08:00", end: "12:00" }] });
    expect(pattern).not.toHaveProperty("tue");
  });

  it("has no exceptions when there is no base version", () => {
    const pattern = formStateToPattern(EMPTY_SCHEDULE_FORM_STATE);
    expect(pattern).not.toHaveProperty("exceptions");
  });

  const ex = (date: string) => ({ date, blocks: [{ start: "09:00", end: "12:00" }] });

  it("carries exceptions dated on or after the new valid_from and prunes older ones", () => {
    const pattern = formStateToPattern(EMPTY_SCHEDULE_FORM_STATE, {
      baseExceptions: [ex("2027-02-01"), ex("2026-12-01"), ex("2027-01-04")],
      validFrom: "2027-01-04",
    });
    expect(pattern.exceptions?.map((item) => item.date)).toEqual([
      "2027-01-04",
      "2027-02-01",
    ]);
  });

  it("omits the exceptions key when all of them are pruned", () => {
    const pattern = formStateToPattern(EMPTY_SCHEDULE_FORM_STATE, {
      baseExceptions: [ex("2026-12-01")],
      validFrom: "2027-01-04",
    });
    expect(pattern).not.toHaveProperty("exceptions");
  });

  it("keeps at most 100 exceptions, dropping the oldest", () => {
    const many = Array.from({ length: 105 }, (_, i) =>
      ex(new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10)),
    );
    const pattern = formStateToPattern(EMPTY_SCHEDULE_FORM_STATE, {
      baseExceptions: many,
      validFrom: "2027-01-01",
    });
    expect(pattern.exceptions).toHaveLength(100);
    expect(pattern.exceptions?.[0]?.date).toBe(many[5]!.date);
  });

  it("round-trips through patternToFormState", () => {
    const form = {
      ...EMPTY_SCHEDULE_FORM_STATE,
      mon: [
        { start: "08:00", end: "12:00" },
        { start: "12:30", end: "16:30" },
      ],
    };
    expect(patternToFormState(formStateToPattern(form))).toEqual(form);
  });
});
