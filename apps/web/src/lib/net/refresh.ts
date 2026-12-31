/**
 * Refreshing a page only when the server answers.
 *
 * `router.refresh()` without a connection makes Next load the page anew, and
 * the browser then shows its own "no internet" page: whatever was typed is
 * gone, and in the installed app there is no way back. `navigator.onLine` is
 * not enough: it stays true on Wi-Fi without internet.
 */

const TIMEOUT_MS = 4000;

/** Whether the Cloxa server answers right now. */
export async function serverReachable(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    // No login, no database and not a page visit: it does not count as activity.
    const response = await fetch("/healthz", {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Refreshes the page's data, or leaves the page as it is without a connection. */
export async function refreshWhenReachable(router: {
  refresh: () => void;
}): Promise<boolean> {
  const reachable = await serverReachable();
  if (reachable) router.refresh();
  return reachable;
}
