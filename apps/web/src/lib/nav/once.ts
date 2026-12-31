import { useSearchParams } from "next/navigation";
import { useSyncExternalStore } from "react";

/**
 * Some addresses ask for something once: "say that it was saved", "open this
 * form". Coming back to that page later ("Terug", the browser's back, F5) must
 * not do it again. What was done is remembered per entry of the browser's
 * history, in this tab only.
 *
 * The parameter stays in the address on purpose. Taking it out with
 * `history.replaceState` leaves the router with the page of the old address:
 * its next refresh then counts as going to another page and jumps to the top.
 */
const STORE = "cloxa.once";
/** Far more than somebody goes back. */
const KEPT = 50;

/** This place in the history; null in browsers that do not tell (it is done again there). */
function entryKey(): string | null {
  return "navigation" in window ? (window.navigation.currentEntry?.key ?? null) : null;
}

function readMarks(): readonly string[] {
  try {
    return (window.sessionStorage.getItem(STORE) ?? "").split(" ").filter(Boolean);
  } catch {
    return [];
  }
}

export function wasDoneHere(name: string, value: string): boolean {
  const key = entryKey();
  return key !== null && readMarks().includes(`${name}=${value}@${key}`);
}

/** What this address asks for with `name` is done: not again when somebody comes back. */
export function markDoneHere(name: string): void {
  const value = new URLSearchParams(window.location.search).get(name);
  const key = entryKey();
  if (value === null || key === null || wasDoneHere(name, value)) return;
  try {
    window.sessionStorage.setItem(
      STORE,
      [...readMarks(), `${name}=${value}@${key}`].slice(-KEPT).join(" "),
    );
  } catch {
    // Storage is off: it is done again, no harm.
  }
}

const neverChanges = () => () => undefined;

/**
 * The value of `name` in the address, or null when it is not there or was done
 * here before. Null on the server, which does not know the history. After
 * `markDoneHere` it is null at the next render: keep what you show in your own
 * state.
 */
export function useAskedOnce(name: string): string | null {
  const value = useSearchParams().get(name);
  return useSyncExternalStore(
    neverChanges,
    () => (value === null || wasDoneHere(name, value) ? null : value),
    () => null,
  );
}
