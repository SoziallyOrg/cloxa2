"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { dropFromAddress } from "@/lib/nav/address";

import { Notice } from "./Notice";

/**
 * "Opgeslagen", on the page a save leads to (`?gecorrigeerd=`, `?verstuurd=1`).
 * It is said once: the parameter leaves the address right away, so coming back
 * to this page ("Terug", the browser's back) never says it again, as if
 * something was saved just now.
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
  const search = useSearchParams();
  const asked = search.has(param);
  const others = new URLSearchParams(search);
  others.delete(param);
  // It belongs to the view it was said on: another week or filter ends it.
  const here = others.toString();
  const [saidOn, setSaidOn] = useState<string | null>(null);
  if (asked && saidOn !== here) setSaidOn(here);
  else if (!asked && saidOn !== null && saidOn !== here) setSaidOn(null);

  useEffect(() => {
    if (asked) dropFromAddress(param);
  }, [asked, param]);

  if (saidOn !== here) return null;
  return (
    <div className={className}>
      <Notice tone="success">{children}</Notice>
    </div>
  );
}
