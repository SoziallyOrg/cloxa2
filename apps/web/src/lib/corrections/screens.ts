/**
 * The correction wizard's screens: their order, which form state shows which
 * one, how far the answers reach, and the marker a history entry carries for
 * the browser's back and forward buttons. Pure.
 */
import {
  canAdvance,
  type CorrectionFormState,
  type CorrectionTargetOption,
} from "./form";

/** In order. "day" is only a screen when the day did not come with the link. */
const SCREENS = ["kind", "day", "moment", "reason"] as const;

export type WizardScreen = (typeof SCREENS)[number];

export function screenOf(
  step: CorrectionFormState["step"],
  dayChosen: boolean,
): WizardScreen {
  if (step === 1) return "kind";
  if (step === 3) return "reason";
  return dayChosen ? "moment" : "day";
}

/** The state that shows `screen`; `screenOf` reads it back. */
export function screenState(
  screen: WizardScreen,
  askDay: boolean,
): { step: CorrectionFormState["step"]; dayChosen: boolean } {
  if (screen === "kind") return { step: 1, dayChosen: !askDay };
  if (screen === "reason") return { step: 3, dayChosen: true };
  return { step: 2, dayChosen: screen === "moment" };
}

const screensFor = (askDay: boolean): readonly WizardScreen[] =>
  askDay ? SCREENS : SCREENS.filter((screen) => screen !== "day");

export function nextScreen(screen: WizardScreen, askDay: boolean): WizardScreen | null {
  const screens = screensFor(askDay);
  return screens[screens.indexOf(screen) + 1] ?? null;
}

export function previousScreen(
  screen: WizardScreen,
  askDay: boolean,
): WizardScreen | null {
  const screens = screensFor(askDay);
  return screens[screens.indexOf(screen) - 1] ?? null;
}

/** The last screen the current answers lead to. */
export function furthestScreen(
  state: CorrectionFormState,
  targets: readonly CorrectionTargetOption[],
  { askDay, tooEarly }: { askDay: boolean; tooEarly: boolean },
): WizardScreen {
  if (state.kind === null) return "kind";
  // Changing or removing needs a day that has something to change.
  if (askDay && state.kind !== "add" && targets.length === 0) return "day";
  return !tooEarly && canAdvance({ ...state, step: 2 }, targets) ? "reason" : "moment";
}

/** `wanted`, or the furthest screen when the answers do not reach it. */
export function clampScreen(
  wanted: WizardScreen,
  furthest: WizardScreen,
  askDay: boolean,
): WizardScreen {
  const screen =
    SCREENS.indexOf(wanted) <= SCREENS.indexOf(furthest) ? wanted : furthest;
  return screen === "day" && !askDay ? "kind" : screen;
}

export interface WizardMarker {
  /** The screen this history entry stands for. */
  readonly screen: WizardScreen;
  /** Entries above the wizard's first one. */
  readonly depth: number;
}

const MARKER = "cloxaWizard";

/** `history.state` with the marker; the router's own fields stay, or back reloads. */
export function withMarker(
  historyState: unknown,
  marker: WizardMarker,
): Record<string, unknown> {
  const kept =
    typeof historyState === "object" && historyState !== null ? historyState : {};
  return { ...kept, [MARKER]: marker };
}

export function readMarker(historyState: unknown): WizardMarker | null {
  if (typeof historyState !== "object" || historyState === null) return null;
  const marker = (historyState as Record<string, unknown>)[MARKER];
  if (typeof marker !== "object" || marker === null) return null;
  const { screen, depth } = marker as Record<string, unknown>;
  const known = SCREENS.find((candidate) => candidate === screen);
  if (!known || typeof depth !== "number" || !Number.isInteger(depth) || depth < 0) {
    return null;
  }
  return { screen: known, depth };
}
