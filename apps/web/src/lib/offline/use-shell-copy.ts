"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { renewShellCopy } from "./browser";

/*
 * Without internet the worker opens its copy of the clock screen (ADR 006). That
 * copy has to say what the clock says now, or somebody at work is offered "Start
 * werk". `facts` is what must be right on it; when they change, the worker fetches
 * a new copy. One that did not come (the connection went at that very moment) is
 * asked for again at the next refresh.
 */

/** What the copy says, as far as this tab knows. Klok comes and goes, this stays. */
let copied: string | null = null;

const never = () => () => {};

/** On Klok, which knows everything on that screen. */
export function useShellCopy(facts: string, refreshedAt: number): void {
  // True only while hydrating: this screen came with the page itself, and the
  // worker kept that page on its way here.
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true,
  );
  const [cameWithPage] = useState(hydrating);
  const first = useRef(true);

  useEffect(() => {
    const isTheCopy = first.current && cameWithPage && window.location.search === "";
    first.current = false;
    if (isTheCopy) copied = facts;
    if (facts === copied) return;
    void renewShellCopy().then((renewed) => {
      if (renewed) copied = facts;
    });
  }, [facts, refreshedAt, cameWithPage]);
}

/**
 * On every other page, from the clock bar's data: a press in the bar, or one on
 * the kiosk that a refresh brings in. Klok sees to its own changes (`onClock`).
 */
export function useShellCopyFromBar(
  facts: string,
  refreshed: unknown,
  onClock: boolean,
): void {
  const known = useRef(facts);

  useEffect(() => {
    if (facts === known.current) return;
    if (onClock) {
      known.current = facts;
      return;
    }
    void renewShellCopy().then((renewed) => {
      if (renewed) known.current = facts;
    });
  }, [facts, refreshed, onClock]);
}
