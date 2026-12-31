"use server";

import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";

import { acceptInvitation, declineInvitation } from "@cloxa/db";

import { createClient } from "@/lib/supabase/server";

import { requireSignedIn } from "../context";

const invitationId = z.uuid();

/** Back to the chooser with a plain error, or on to the post-login router. */
async function answer(
  formData: FormData,
  run: (id: string) => Promise<unknown>,
): Promise<never> {
  await requireSignedIn();
  const parsed = invitationId.safeParse(formData.get("invitationId"));
  if (!parsed.success) redirect("/kies-organisatie?fout=1", RedirectType.replace);
  try {
    await run(parsed.data);
  } catch {
    redirect("/kies-organisatie?fout=1", RedirectType.replace);
  }
  redirect("/start", RedirectType.replace);
}

/** The invitee accepts one invitation. The database checks that it is theirs and still open. */
export async function acceptInvitationAction(formData: FormData): Promise<never> {
  return answer(formData, async (id) =>
    acceptInvitation(await createClient(), { invitationId: id }),
  );
}

/** The invitee declines one invitation: it is closed and the invited membership removed. */
export async function declineInvitationAction(formData: FormData): Promise<never> {
  return answer(formData, async (id) =>
    declineInvitation(await createClient(), { invitationId: id }),
  );
}
