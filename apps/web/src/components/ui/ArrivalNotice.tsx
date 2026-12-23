"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { markDoneHere, useAskedOnce } from "@/lib/nav/once";

import { Notice } from "./Notice";

/**
 * "Opgeslagen", on the page a save leads to (`?gecorrigeerd=`, `?verstuurd=1`).
 * It is said once: coming back to this page ("Terug", the browser's back) never
 * says it again, as if something was saved just now.
 */
export function ArrivalNotice({
  param,
  className,
  children,
}: {
  /** The parameter that asked for it. */
  param: string;
  className?: string;
  children: ReactNode;
}) {
  const asked = useAskedOnce(param);
  const others = new URLSearchParams(useSearchParams());
  others.delete(param);
  // It belongs to the view it was said on: another week or filter ends it.
  const here = others.toString();
  const [said, setSaid] = useState<{ on: string; time: number } | null>(null);
  const [wasAsked, setWasAsked] = useState<string | null>(null);
  if (asked !== wasAsked) {
    setWasAsked(asked);
    if (asked !== null) setSaid({ on: here, time: (said?.time ?? 0) + 1 });
  } else if (said !== null && said.on !== here) {
    setSaid(null);
  }

  useEffect(() => {
    if (asked !== null) markDoneHere(param);
  }, [asked, param]);

  if (said === null) return null;
  return (
    <div className={className}>
      {/* The key: a second save on the same page is said again. */}
      <Notice key={said.time} tone="success">
        {children}
      </Notice>
    </div>
  );
}
