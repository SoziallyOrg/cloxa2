/** The part of `document` the refresh timer needs (a fake in tests). */
export interface VisibilitySource {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Calls `refresh` every `intervalMs` while the page is visible. A hidden tab
 * (another tab in front, a minimised window, a locked screen) sends no
 * requests at all; when it comes back it refreshes once right away, then
 * keeps the interval. Returns the cleanup.
 */
export function startVisibleRefresh(
  source: VisibilitySource,
  refresh: () => void,
  intervalMs: number,
): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;

  const start = () => {
    if (timer === null) timer = setInterval(refresh, intervalMs);
  };
  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const onChange = () => {
    if (source.visibilityState === "visible") {
      if (timer !== null) return;
      refresh();
      start();
    } else {
      stop();
    }
  };

  if (source.visibilityState === "visible") start();
  source.addEventListener("visibilitychange", onChange);
  return () => {
    stop();
    source.removeEventListener("visibilitychange", onChange);
  };
}

/** Someone is typing or has a dialog open: an automatic refresh can wait. */
export function isBusyWithForm(): boolean {
  if (document.querySelector("dialog[open]")) return true;
  const focused = document.activeElement;
  return (
    focused instanceof HTMLTextAreaElement ||
    (focused instanceof HTMLInputElement && focused.value !== "")
  );
}

/**
 * Lets an open panel or a field that is being filled in hold up the automatic refresh,
 * at most `limitMs` after the last moment that nothing did. Ask it at every refresh.
 */
export function createHoldUp(isBusy: () => boolean, limitMs: number): () => boolean {
  let lastFreeAt = Date.now();
  return () => {
    if (isBusy()) return Date.now() - lastFreeAt < limitMs;
    lastFreeAt = Date.now();
    return false;
  };
}
