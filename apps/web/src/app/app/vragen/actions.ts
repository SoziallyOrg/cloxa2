"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  requestCorrection,
  withdrawCorrection,
  type RequestCorrectionInput,
} from "@cloxa/db";

import { requireEmployeeArea } from "@/lib/auth/context";
import {
  mapCorrectionError,
  mapWithdrawError,
  type CorrectionErrorKey,
  type WithdrawErrorKey,
} from "@/lib/clock/errors";
import { createClient } from "@/lib/supabase/server";

const idSchema = z.uuid();

export interface WithdrawCorrectionResult {
  ok: boolean;
  errorKey?: WithdrawErrorKey;
}

export async function withdrawCorrectionAction(
  formData: FormData,
): Promise<WithdrawCorrectionResult> {
  await requireEmployeeArea();
  const parsed = idSchema.safeParse(formData.get("id"));
  if (!parsed.success) return { ok: false, errorKey: "questions.withdrawFailed" };

  const supabase = await createClient();
  try {
    await withdrawCorrection(supabase, { id: parsed.data });
  } catch (error) {
    // Refresh the list anyway: a refusal usually means a manager decided a
    // moment ago, and the new status should show.
    revalidatePath("/app/vragen");
    return { ok: false, errorKey: mapWithdrawError(error) };
  }
  revalidatePath("/app/vragen");
  return { ok: true };
}

export interface SubmitCorrectionResult {
  ok: boolean;
  errorKey?: CorrectionErrorKey;
}

export async function submitCorrectionAction(
  input: RequestCorrectionInput,
): Promise<SubmitCorrectionResult> {
  await requireEmployeeArea();
  const supabase = await createClient();
  try {
    await requestCorrection(supabase, input);
  } catch (error) {
    return { ok: false, errorKey: mapCorrectionError(error) };
  }
  revalidatePath("/app/vragen");
  return { ok: true };
}
