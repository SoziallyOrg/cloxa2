"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  RpcError,
  setSchedule,
  schedulePatternSchema,
  type SchedulePattern,
} from "@cloxa/db";

import { brusselsDayKey } from "@cloxa/domain";

import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { addDays } from "@/lib/corrections/days";
import { buildDayOverride } from "@/lib/schedule/day-override";
import { mapSetScheduleError } from "@/lib/manage/errors";
import { createClient } from "@/lib/supabase/server";

export interface SetScheduleActionInput {
  readonly validFrom: string;
  readonly pattern: SchedulePattern;
}

export interface SetDayOverrideInput {
  readonly date: string;
  /** Empty: the day is off ("geen werk gepland"). No reason is ever stored. */
  readonly blocks: readonly { start: string; end: string }[];
}

export interface SetScheduleActionResult {
  readonly ok: boolean;
  readonly errorKey?: string;
}

const validFromSchema = z.iso.date();
const employeeIdSchema = z.uuid();

/**
 * Bound with the employee id from the page (`setScheduleAction.bind(null,
 * employee.id)`), so the client form only ever sends `{ validFrom, pattern }`.
 * Re-validates the pattern with the same zod schema the RPC wrapper uses
 * (`@cloxa/db`'s `schedulePatternSchema`) before calling it, purely for a
 * friendlier error than a raw `ZodError`; the database has the last word.
 */
export async function setScheduleAction(
  employeeId: string,
  input: SetScheduleActionInput,
): Promise<SetScheduleActionResult> {
  await requireManager();
  const parsedEmployeeId = employeeIdSchema.safeParse(employeeId);
  const validFrom = validFromSchema.safeParse(input.validFrom);
  const pattern = schedulePatternSchema.safeParse(input.pattern);
  if (!parsedEmployeeId.success || !validFrom.success || !pattern.success) {
    return { ok: false, errorKey: "schedule.errorInvalidPattern" };
  }

  const supabase = await createClient();
  try {
    await setSchedule(supabase, {
      employeeId: parsedEmployeeId.data,
      validFrom: validFrom.data,
      pattern: pattern.data,
    });
  } catch (error) {
    if (error instanceof RpcError) {
      return { ok: false, errorKey: mapSetScheduleError(error) };
    }
    throw error;
  }

  revalidatePath(`/manage/medewerker/${employeeId}`);
  revalidatePath(`/manage/medewerker/${employeeId}/rooster`);
  return { ok: true };
}

/**
 * "Vrij" or other hours for one day (today or later): appends a version that
 * counts for that day only (`lib/schedule/day-override`), through the same audited RPC as the weekly
 * editor. Past days are not changed here: backdating goes through the weekly
 * editor, which asks for a confirmation.
 */
export async function setDayOverrideAction(
  employeeId: string,
  input: SetDayOverrideInput,
): Promise<SetScheduleActionResult> {
  await requireManager();
  const parsedEmployeeId = employeeIdSchema.safeParse(employeeId);
  const date = validFromSchema.safeParse(input.date);
  const blocks = z
    .array(z.strictObject({ start: z.string(), end: z.string() }))
    .max(6)
    .safeParse(input.blocks);
  if (!parsedEmployeeId.success || !date.success || !blocks.success) {
    return { ok: false, errorKey: "schedule.errorInvalidPattern" };
  }
  const todayKey = brusselsDayKey(nowMs());
  if (date.data < todayKey || date.data > addDays(todayKey, 366)) {
    return { ok: false, errorKey: "schedule.errorInvalidValidFrom" };
  }

  const supabase = await createClient();
  const { data: rows, error: readError } = await supabase
    .from("schedules")
    .select("valid_from, version, pattern, day_change")
    .eq("employee_id", parsedEmployeeId.data)
    .lte("valid_from", date.data);
  if (readError) return { ok: false, errorKey: "schedule.errorGeneric" };

  const built = buildDayOverride(
    rows.map((row) => ({
      valid_from: row.valid_from,
      version: row.version,
      pattern: row.pattern as SchedulePattern,
      day_change: row.day_change,
    })),
    date.data,
    blocks.data,
  );
  if (!built.ok) return { ok: false, errorKey: "schedule.errorInvalidPattern" };

  const pattern = schedulePatternSchema.safeParse(built.pattern);
  if (!pattern.success) return { ok: false, errorKey: "schedule.errorInvalidPattern" };
  try {
    await setSchedule(supabase, {
      employeeId: parsedEmployeeId.data,
      validFrom: built.validFrom,
      pattern: pattern.data,
      dayChange: true,
    });
  } catch (error) {
    if (error instanceof RpcError) {
      return { ok: false, errorKey: mapSetScheduleError(error) };
    }
    throw error;
  }

  revalidatePath(`/manage/medewerker/${employeeId}`);
  revalidatePath(`/manage/medewerker/${employeeId}/rooster`);
  revalidatePath("/manage");
  return { ok: true };
}
