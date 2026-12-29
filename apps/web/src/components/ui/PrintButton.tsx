"use client";

import { Button } from "./Button";

/** Opens the browser's print window, where the page can be saved as pdf too. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button type="button" onClick={() => window.print()}>
      {label}
    </Button>
  );
}
