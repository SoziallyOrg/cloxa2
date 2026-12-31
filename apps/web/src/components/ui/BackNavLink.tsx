"use client";

import Link from "next/link";
import type { Route } from "next";
import type { MouseEvent, ReactNode } from "react";

import { isRightBefore, stepsBack } from "@/lib/nav/steps-back";

/** Steps back to `href`, 0 when the person did not come from there. */
function historySteps(href: string, exact: boolean): number {
  // The Navigation API is not in every browser yet: then the link simply
  // opens its own address.
  if (!("navigation" in window)) return 0;
  const { currentEntry } = window.navigation;
  if (!currentEntry) return 0;
  const target = new URL(href, window.location.href);
  const entries = window.navigation.entries();
  if (exact) return isRightBefore(entries, currentEntry.index, target.href) ? 1 : 0;
  return stepsBack(entries, currentEntry.index, target.pathname);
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
  finished = false,
  children,
}: {
  href: string;
  className: string;
  /**
   * This page is done with (a sent form): the link takes its place in the
   * history, or steps back when `href` itself is right before it, so the same
   * page is never there twice.
   */
  finished?: boolean;
  children: ReactNode;
}) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const plainClick =
      event.button === 0 &&
      !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
    if (!plainClick) return;
    const steps = historySteps(href, finished);
    if (steps === 0) return;
    event.preventDefault();
    window.history.go(-steps);
  };
  return (
    <Link
      href={href as Route}
      replace={finished}
      className={className}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}
