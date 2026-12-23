"use server";

import { refresh } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";

import type { ShiftState } from "@cloxa/domain";
import {
  clock,
  clockOffline,
  myStatus,
  RpcError,
  type ClockInput,
  type ClockOfflineInput,
} from "@cloxa/db";

import { requireEmployeeArea } from "@/lib/auth/context";
import { mapClockError, type ClockErrorKey } from "@/lib/clock/errors";
import { canChooseSite } from "@/lib/clock/site-choice";
import { setChosenSiteId } from "@/lib/clock/site-cookie";
import { loadClockingSites } from "@/lib/clock/sites";
import { statusForEmployee } from "@/lib/clock/status";
import { outcomeFromError, outcomeFromResult } from "@/lib/offline/outcome";
import type { SyncOutcome } from "@/lib/offline/queue";
import { createClient } from "@/lib/supabase/server";

export type ClockActionResult =
  | {
      ok: true;
      eventId: string;
      /** The server clock when it was recorded (ISO), shown on the confirmation. */
      serverAt: string;
    }
  | { ok: false; errorKey: ClockErrorKey };

/**
 * The clock-in is the fact; where it happens is extra. When telework was
 * switched off between the question and the press (or while the press sat in
 * the offline queue), the clock-in is recorded without a location.
 */
async function withoutLocationWhenOff<I extends { workLocation?: unknown }, R>(
  input: I,
  send: (input: I) => Promise<R>,
): Promise<R> {
  try {
    return await send(input);
  } catch (error) {
    if (
      input.workLocation === undefined ||
      !(error instanceof RpcError) ||
      error.message !== "telework_disabled"
    ) {
      throw error;
    }
    const rest = { ...input };
    delete rest.workLocation;
    return send(rest);
  }
}

/**
 * Live clocking from `/app`. Never throws to the client: the idempotency
 * key is minted client-side and reused on retry, so a thrown error there
 * would strand the caller without a way to retry with the same key.
 */
export async function clockAction(input: ClockInput): Promise<ClockActionResult> {
  await requireEmployeeArea();
  const supabase = await createClient();
  let eventId: string;
  let serverAt: string;
  try {
    const event = await withoutLocationWhenOff(input, (next) => clock(supabase, next));
    eventId = event.id;
    serverAt = event.server_at;
  } catch (error) {
    return { ok: false, errorKey: mapClockError(error) };
  }
  // The new state travels back with this response, so the screen can't show
  // the old one after the confirmation (a separate client refresh could race).
  refresh();
  return { ok: true, eventId, serverAt };
}

/**
 * Syncs one queued offline clock action (ADR 006). Like `clockAction`, it
 * never throws: the queue keeps the entry on `retry` and drops it otherwise.
 */
export async function syncOfflineClockAction(
  input: ClockOfflineInput,
): Promise<SyncOutcome> {
  await requireEmployeeArea();
  const supabase = await createClient();
  let outcome: SyncOutcome;
  try {
    outcome = outcomeFromResult(
      await withoutLocationWhenOff(input, (next) => clockOffline(supabase, next)),
    );
  } catch (error) {
    return outcomeFromError(error);
  }
  // A recorded event or a new request changes what the screen shows.
  if (outcome.outcome !== "rejected") refresh();
  return outcome;
}

const siteIdSchema = z.uuid();

/**
 * Remembers the employee's chosen site, after checking it's really theirs.
 * Never mid-shift: while a shift is open the site stays the shift's own, so a
 * stale picker (another tab) is refused and Klok shows why
 * (`sitePicker.changeBlocked`). Klok takes the picker's place in the history:
 * "back" never asks again where somebody works.
 */
export async function chooseSiteAction(formData: FormData): Promise<void> {
  const context = await requireEmployeeArea();
  const parsed = siteIdSchema.safeParse(formData.get("siteId"));
  if (!parsed.success) redirect("/app", RedirectType.replace);

  const supabase = await createClient();
  let sites: Awaited<ReturnType<typeof loadClockingSites>>;
  let statusRows: Awaited<ReturnType<typeof myStatus>>;
  try {
    [sites, statusRows] = await Promise.all([
      loadClockingSites(supabase, context.employeeId),
      myStatus(supabase),
    ]);
  } catch {
    redirect("/app", RedirectType.replace);
  }

  const status = statusForEmployee(statusRows, context.employeeId);
  const allowed = canChooseSite({
    siteIds: sites.map((site) => site.id),
    state: (status?.state as ShiftState | undefined) ?? "off",
    openShiftSiteId: status?.last_event_site_id ?? null,
    siteId: parsed.data,
  });
  if (!allowed) redirect("/app", RedirectType.replace);

  await setChosenSiteId(parsed.data);
  redirect("/app", RedirectType.replace);
}
