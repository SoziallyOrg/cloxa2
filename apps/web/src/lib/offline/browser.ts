/**
 * Browser-only glue for offline clocking: feature detection, the service
 * worker registration and the shell cache cleanup. Call from effects only.
 */

import { indexedDbQueueStorage, pendingFor } from "./queue";

/** Must match `CACHE` in `public/sw.js`. */
export const SHELL_CACHE = "cloxa-shell-v1";
/** The clock screen, and the worker's scope. */
const SHELL_PATH = "/app";
/**
 * Opens the kept clock screen, also when the server does answer but with an error.
 * Must match `SAVED_PARAM` and `SAVED_VALUE` in `public/sw.js`.
 */
export const SAVED_CLOCK_PATH = "/app?klok=bewaard";
/** The message `public/sw.js` answers with a new copy of that screen. */
const RENEW_SHELL = "renew-shell";

/**
 * Queueing needs IndexedDB (the queue) and service workers (so the clock
 * screen still opens offline). Without either, the old "clocking is not
 * possible offline" behaviour stays.
 */
export function supportsOfflineQueue(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.indexedDB !== "undefined" &&
    "serviceWorker" in navigator &&
    window.isSecureContext
  );
}

/** Scoped to /app: the worker never sees /manage, /kiosk or /login. */
export async function registerShellWorker(): Promise<void> {
  if (!supportsOfflineQueue()) return;
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: SHELL_PATH });
  } catch {
    // Offline shell unavailable (e.g. private mode); clocking still works online.
  }
}

/**
 * Asks the worker to fetch its copy of the clock screen again, because what it
 * says has changed. Works from every page (Beheer too). True once it is up to
 * date, also when there was no copy; false without a connection.
 */
export async function renewShellCopy(): Promise<boolean> {
  if (!supportsOfflineQueue()) return true;
  try {
    const registration = await navigator.serviceWorker.getRegistration(SHELL_PATH);
    const worker = registration?.active;
    if (!worker) return true;
    const { port1, port2 } = new MessageChannel();
    return await new Promise<boolean>((resolve) => {
      port1.onmessage = (event) => {
        port1.close();
        resolve(event.data === true);
      };
      worker.postMessage(RENEW_SHELL, [port2]);
    });
  } catch {
    return false;
  }
}

/** Is there a kept clock screen to go to? Only then is `SAVED_CLOCK_PATH` offered. */
export async function hasShellCopy(): Promise<boolean> {
  if (!supportsOfflineQueue() || !navigator.serviceWorker.controller) return false;
  try {
    // `has` first: `open` would make the cache.
    if (!(await caches.has(SHELL_CACHE))) return false;
    const cache = await caches.open(SHELL_CACHE);
    return (await cache.match(SHELL_PATH)) !== undefined;
  } catch {
    return false;
  }
}

/** After sign-out: the next person on a shared phone must not see the old screen. */
export async function clearShellCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    await caches.delete(SHELL_CACHE);
  } catch {
    // Nothing cached, or storage blocked: nothing to clear.
  }
}

/** Every clock action still queued on this device, for a page that does not know who it is. */
export async function queuedCountForAnyone(): Promise<number> {
  if (!supportsOfflineQueue()) return 0;
  try {
    return (await indexedDbQueueStorage()?.list())?.length ?? 0;
  } catch {
    return 0;
  }
}

/**
 * How many clock actions of this employee are still queued on this device,
 * for the sign-out warning on screens that don't run the queue themselves.
 */
export async function queuedCountFor(employeeId: string): Promise<number> {
  if (!supportsOfflineQueue()) return 0;
  try {
    const storage = indexedDbQueueStorage();
    return storage ? pendingFor(await storage.list(), employeeId).length : 0;
  } catch {
    return 0;
  }
}
