"use server";

import type { Route } from "next";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";

import { kioskClock, kioskVisit, type KioskResult } from "@cloxa/db";

import { nowMs } from "@/lib/clock/now";
import { ownDay, type KioskDay } from "@/lib/kiosk/day";
import { kioskFailureCode } from "@/lib/kiosk/errors";
import { clearKioskSecret, readKioskSecret } from "@/lib/kiosk/device-cookie";
import { createAnonClient } from "@/lib/supabase/server";

/**
 * The kiosk's calls. Always the anon client with the device secret from the
 * cookie: never a user session, and the database decides everything (device,
 * site, PIN, limits). Refusals are values, never thrown, so the screen can
 * always explain what happened.
 */
export type KioskActionResult = KioskResult;

/** The PIN check's answer, with the person's own day when this tablet shows it. */
export type KioskVisitResult = KioskActionResult & { readonly day?: KioskDay | null };

const refused = (error: string): Extract<KioskActionResult, { ok: false }> => ({
  ok: false,
  error,
  triesLeft: null,
  retryAfterSeconds: null,
});

const statusInput = z.strictObject({
  employeeId: z.uuid(),
  pin: z.string().regex(/^[0-9]{4,6}$/),
});

const clockInput = statusInput.extend({
  type: z.enum(["clock_in", "clock_out", "break_start", "break_end"]),
  idempotencyKey: z.uuid(),
});

async function withDevice<R extends KioskActionResult>(
  call: (deviceSecret: string) => Promise<R>,
): Promise<R | Extract<KioskActionResult, { ok: false }>> {
  const deviceSecret = await readKioskSecret();
  if (deviceSecret === null) return refused("device_unknown");

  let result: R;
  try {
    result = await call(deviceSecret);
  } catch (error) {
    return refused(kioskFailureCode(error));
  }
  // Revoked (or re-paired elsewhere): forget the secret for good.
  if (!result.ok && result.error === "device_unknown") await clearKioskSecret();
  return result;
}

export async function kioskVisitAction(input: {
  employeeId: string;
  pin: string;
}): Promise<KioskVisitResult> {
  const parsed = statusInput.safeParse(input);
  if (!parsed.success) return refused("pin_invalid");
  return withDevice<KioskVisitResult>(async (deviceSecret) => {
    const { result, record } = await kioskVisit(createAnonClient(), {
      deviceSecret,
      ...parsed.data,
    });
    if (!result.ok || record === null) return result;
    return { ...result, day: ownDay(record, result.state, nowMs()) };
  });
}

export async function kioskClockAction(input: {
  employeeId: string;
  pin: string;
  type: string;
  idempotencyKey: string;
}): Promise<KioskActionResult> {
  const parsed = clockInput.safeParse(input);
  if (!parsed.success) return refused("invalid_input");
  return withDevice((deviceSecret) =>
    kioskClock(createAnonClient(), { deviceSecret, ...parsed.data }),
  );
}

/** "Opnieuw koppelen" on a revoked tablet: forget the old secret, then pair. */
export async function forgetKioskAction(): Promise<void> {
  await clearKioskSecret();
  redirect("/kiosk/koppelen" as Route, RedirectType.replace);
}
