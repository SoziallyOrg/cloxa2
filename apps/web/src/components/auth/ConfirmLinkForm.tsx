"use client";

import { useActionState } from "react";

import { t } from "@cloxa/i18n";

import { Button } from "@/components/ui/Button";
import { Stack } from "@/components/ui/Stack";
import { confirmEmailLink } from "@/lib/auth/actions/confirm";
import { INITIAL_FORM_STATE, type FormState } from "@/lib/auth/form-state";
import { serverReachable } from "@/lib/net/refresh";
import { clearShellCache } from "@/lib/offline/browser";

export interface ConfirmLinkFormProps {
  tokenHash: string;
  type: string;
  next: string | null;
}

/**
 * This way in skips the login page, which clears the clock screen kept for offline:
 * on a shared device it would stay the one of the person before. Without a connection
 * nobody signs in, and it is all there is.
 */
async function confirmHere(
  previous: FormState,
  formData: FormData,
): Promise<FormState> {
  if (await serverReachable()) await clearShellCache();
  return confirmEmailLink(previous, formData);
}

/** One big button: the email link is only used when the person presses it. */
export function ConfirmLinkForm({ tokenHash, type, next }: ConfirmLinkFormProps) {
  const [state, action, pending] = useActionState(confirmHere, INITIAL_FORM_STATE);

  return (
    <form action={action}>
      <Stack gap="md">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        {next ? <input type="hidden" name="next" value={next} /> : null}
        {state.error ? (
          <p role="alert" className="text-lg font-semibold text-danger">
            {state.error}
          </p>
        ) : null}
        <Button type="submit" wide loading={pending}>
          {t("auth.confirm.submit")}
        </Button>
      </Stack>
    </form>
  );
}
