"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { decideCorrection, RpcError } from "@cloxa/db";

import { requireManager } from "@/lib/auth/context";
import { mapDecideCorrectionError, type ManageActionResult } from "@/lib/manage/errors";
import { createClient } from "@/lib/supabase/server";

const idSchema = z.uuid();
const noteSchema = z.string().trim().min(1).max(280);

/**
 * A refusal comes back as a result, not as a redirect: the card says it, and
 * the list, its filters and a typed reason stay where they are.
 */
async function decide(
  decision: Parameters<typeof decideCorrection>[1],
): Promise<ManageActionResult> {
  const supabase = await createClient();
  try {
    await decideCorrection(supabase, decision);
  } catch (error) {
    if (error instanceof RpcError) {
      return { ok: false, errorKey: mapDecideCorrectionError(error) };
    }
    throw error;
  }
  revalidatePath("/manage/vragen");
  revalidatePath("/manage");
  return { ok: true };
}

export async function approveCorrectionAction(id: string): Promise<ManageActionResult> {
  await requireManager();
  return decide({ id: idSchema.parse(id), decision: "approved" });
}

export async function rejectCorrectionAction(
  id: string,
  note: string,
): Promise<ManageActionResult> {
  await requireManager();
  const noteParsed = noteSchema.safeParse(note);
  if (!noteParsed.success) {
    return { ok: false, errorKey: "manageVragen.rejectNoteRequired" };
  }
  return decide({
    id: idSchema.parse(id),
    decision: "rejected",
    note: noteParsed.data,
  });
}
