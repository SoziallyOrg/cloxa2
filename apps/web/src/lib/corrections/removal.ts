/**
 * What can be taken away in one request. The database replays the hours without
 * the removed registrations, so half a pause or half a shift is refused as soon
 * as something comes after it: a pause goes with its start and end, a shift with
 * everything in it. Pure, no words.
 */

/** Most registrations one request may remove (`correction_parse`, `requestCorrectionInput`). */
export const MAX_REMOVED = 10;

/** A single press, a pause, or a whole shift. */
export type RemovedKind = "moment" | "break" | "shift";

interface Registration {
  readonly id: string;
  readonly type: string;
  /** The newest registration of all: the only one that can go on its own. */
  readonly last?: true;
}

export interface Removal<T> {
  readonly kind: RemovedKind;
  /** In order. The first one also names the choice: no two choices share it. */
  readonly events: readonly T[];
}

/** What a set of registrations, oldest first, is together; `null` when it is no whole. */
export function removedKind(types: readonly string[]): RemovedKind | null {
  if (types.length === 1) return "moment";
  if (types.length === 2 && types[0] === "break_start" && types[1] === "break_end") {
    return "break";
  }
  const oneShift =
    types[0] === "clock_in" &&
    types.slice(1).every((type) => type !== "clock_in") &&
    types.slice(0, -1).every((type) => type !== "clock_out");
  return oneShift ? "shift" : null;
}

function breaksOf<T extends Registration>(shift: readonly T[]): Removal<T>[] {
  return shift.flatMap((event, index) => {
    if (event.type !== "break_start") return [];
    const next = shift[index + 1];
    // A pause that still runs has only its start.
    const events = next?.type === "break_end" ? [event, next] : [event];
    return [{ kind: "break" as const, events }];
  });
}

/** What can go from these registrations (oldest first), and the shifts too long to go at once. */
export function removalsOf<T extends Registration>(
  registrations: readonly T[],
): { choices: Removal<T>[]; tooLong: Removal<T>[] } {
  const groups: T[][] = [];
  let open = false;
  for (const event of registrations) {
    const current = groups.at(-1);
    if (open && current && event.type !== "clock_in") current.push(event);
    else groups.push([event]);
    open = event.type === "clock_in" || (open && event.type !== "clock_out");
  }

  const choices: Removal<T>[] = [];
  const tooLong: Removal<T>[] = [];
  for (const events of groups) {
    // Outside any shift: it stands on its own.
    if (events[0]!.type !== "clock_in") {
      choices.push({ kind: "moment", events });
      continue;
    }
    const breaks = breaksOf(events);
    choices.push(...breaks);
    const last = events.at(-1)!;
    // The start of a running pause or shift is that pause or shift already.
    if (last.last && last.type !== "clock_in" && last.type !== "break_start") {
      choices.push({ kind: "moment", events: [last] });
    }
    (events.length > MAX_REMOVED ? tooLong : choices).push({ kind: "shift", events });
  }
  return { choices, tooLong };
}
