"use client";

import { Button, type ButtonSize } from "./Button";

/** Opens the browser's print window, where the page can be saved as pdf too. */
export function PrintButton({
  label,
  size = "md",
}: {
  label: string;
  size?: ButtonSize;
}) {
  return (
    <Button type="button" size={size} onClick={() => window.print()}>
      {label}
    </Button>
  );
}
