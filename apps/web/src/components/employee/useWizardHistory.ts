"use client";

import { useEffect, useEffectEvent, useRef } from "react";

import { readMarker, withMarker, type WizardScreen } from "@/lib/corrections/screens";

/** How long to wait for the browser to arrive before going on anyway. */
const TRAVEL_TIMEOUT_MS = 1000;

const address = () => window.location.pathname + window.location.search;

/**
 * One history entry per step of the correction wizard, so the browser's (or
 * phone's) back and forward buttons move between its screens. The address stays
 * the same and no URL is passed to `pushState`, so the router does not navigate:
 * nothing is requested or remounted and the answers stay.
 */
export function useWizardHistory({
  screen,
  show,
  clamp,
}: {
  /** The screen shown now; `null` while sending and when done. */
  screen: WizardScreen | null;
  show: (screen: WizardScreen) => void;
  /** The screen itself, or the furthest one the answers reach. */
  clamp: (wanted: WizardScreen) => WizardScreen;
}) {
  // stack[n] is the screen of the n-th entry above the wizard's first one.
  const stack = useRef<WizardScreen[]>([]);
  const depth = useRef(0);
  const home = useRef<string | null>(null);
  const arriving = useRef<(() => void) | null>(null);
  const goingBack = useRef(false);
  const folded = useRef(0);

  /** Writes the marker on the current entry, when it is missing or out of date. */
  function mark() {
    const wanted = stack.current[depth.current];
    if (!wanted || arriving.current || address() !== home.current) return;
    const marker = readMarker(window.history.state);
    if (marker?.screen === wanted && marker.depth === depth.current) return;
    window.history.replaceState(
      withMarker(window.history.state, { screen: wanted, depth: depth.current }),
      "",
    );
  }

  /** Back to the first entry in one jump, without changing the screen. */
  function jumpToFirst(steps: number): Promise<void> {
    depth.current = 0;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        arriving.current = null;
        resolve();
      }, TRAVEL_TIMEOUT_MS);
      arriving.current = () => {
        window.clearTimeout(timer);
        arriving.current = null;
        mark();
        // Later, so the router's own popstate listener has run before anything
        // else starts: its restore would drop a server action sent before it.
        window.setTimeout(resolve, 0);
      };
      window.history.go(-steps);
    });
  }

  const onPopState = useEffectEvent((event: PopStateEvent) => {
    goingBack.current = false;
    if (arriving.current) {
      arriving.current();
      return;
    }
    // Another address: the person is leaving the wizard.
    if (screen === null || address() !== home.current) return;
    // No marker: the first entry, as the router wrote it.
    const marker = readMarker(event.state);
    const at = marker?.depth ?? 0;
    const wanted = marker?.screen ?? stack.current[0];
    if (!wanted) return;
    depth.current = at;
    stack.current[at] = wanted;
    const shown = clamp(wanted);
    if (shown !== wanted) {
      // The answers no longer reach this screen: go back to the entry that fits.
      const fits = stack.current.slice(0, at).lastIndexOf(shown);
      if (fits === -1) stack.current[at] = shown;
      else window.history.go(fits - at);
    }
    show(shown);
  });

  const begin = useEffectEvent(() => {
    // Once: a second run (strict mode) would jump back twice.
    if (home.current !== null || screen === null) return;
    home.current = address();
    stack.current = [screen];
    const marker = readMarker(window.history.state);
    // Left from an earlier visit or a reload: the answers are gone, so drop back
    // to the first entry and start there.
    if (marker && marker.depth > 0) void jumpToFirst(marker.depth);
    else mark();
  });

  useEffect(() => {
    const listener = (event: PopStateEvent) => onPopState(event);
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, []);
  useEffect(() => begin(), []);
  // The router rewrites the current entry without our marker when it updates.
  useEffect(() => {
    if (screen !== null) mark();
  });

  return {
    /** A step forward: one more history entry. */
    forward(next: WizardScreen) {
      mark();
      const at = depth.current + 1;
      stack.current = [...stack.current.slice(0, at), next];
      depth.current = at;
      window.history.pushState(
        withMarker(window.history.state, { screen: next, depth: at }),
        "",
      );
      show(next);
    },
    /**
     * The same as the browser's back when the entry before is the previous
     * screen; else (the wizard started further on) it only shows that screen.
     */
    back(previous: WizardScreen) {
      // A second tap before the browser arrived would go two steps.
      if (goingBack.current) return;
      if (depth.current > 0 && stack.current[depth.current - 1] === previous) {
        goingBack.current = true;
        window.history.back();
        return;
      }
      stack.current[depth.current] = previous;
      show(previous);
    },
    /** Before sending: what comes next replaces the whole wizard. */
    fold(): Promise<void> {
      folded.current = depth.current;
      return folded.current === 0 ? Promise.resolve() : jumpToFirst(folded.current);
    },
    /** Sending failed: the step entries come back. */
    unfold() {
      const from = readMarker(window.history.state)?.depth ?? 0;
      for (let at = from + 1; at <= folded.current; at += 1) {
        const step = stack.current[at];
        if (!step) break;
        window.history.pushState(
          withMarker(window.history.state, { screen: step, depth: at }),
          "",
        );
      }
      depth.current = folded.current;
    },
  };
}
