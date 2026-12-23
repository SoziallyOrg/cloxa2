"use client";

import Link from "next/link";
import type { Route } from "next";
import type { MouseEvent, ReactNode } from "react";

import { stepsBack } from "@/lib/nav/steps-back";

/** Steps back to `href`, 0 when the person did not come from there. */
function historySteps(href: string): number {
  // The Navigation API is not in every browser yet: then the link simply
  // opens its own address.
  if (!("navigation" in window)) return 0;
  const { currentEntry } = window.navigation;
  if (!currentEntry) return 0;
  const target = new URL(href, window.location.href).pathname;
  return stepsBack(window.navigation.entries(), currentEntry.index, target);
}

/**
 * The link of a "Terug naar Team": when the person came from there it goes
 * back in the history, so the list returns with its filters and scroll
 * position. Otherwise (a bookmark, a browser that does not tell) it is the
 * plain link it looks like.
 */
export function BackNavLink({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: ReactNode;
}) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const plainClick =
      event.button === 0 &&
      !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
    if (!plainClick) return;
    const steps = historySteps(href);
    if (steps === 0) return;
    event.preventDefault();
    window.history.go(-steps);
  };
  return (
    <Link href={href as Route} className={className} onClick={onClick}>
      {children}
    </Link>
  );
}
