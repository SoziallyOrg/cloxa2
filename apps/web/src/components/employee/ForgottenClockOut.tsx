"use client";

import { useState } from "react";

import { Button } from "../ui/Button";
import type { ClockActionCallback } from "../clock/ClockActions";
import { error as errorHaptic } from "../ui/haptics";

/**
 * A shift open for longer than a shift can be: one question, one button.
 * The press stops work now; the caller then opens the correction wizard for
 * the real end time. No success overlay: the next screen is the answer.
 */
export function ForgottenClockOut({
  title,
  body,
  action,
  onPress,
  disabled,
  surface,
}: {
  title: string;
  body: string;
  action: string;
  onPress: ClockActionCallback;
  disabled: boolean;
  surface: "forest" | "amber" | "light";
}) {
  const [pending, setPending] = useState(false);

  async function press() {
    if (pending) return;
    setPending(true);
    const result = await onPress();
    // On success the page is already navigating: keep the button busy.
    if (!result || result === "cancelled") {
      setPending(false);
      if (!result) errorHaptic();
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-title-3">{title}</h2>
      <p className="text-body">{body}</p>
      <Button
        size="xl"
        variant={surface === "forest" ? "action" : "primary"}
        loading={pending}
        disabled={disabled || pending}
        onClick={() => void press()}
      >
        {action}
      </Button>
    </div>
  );
}
