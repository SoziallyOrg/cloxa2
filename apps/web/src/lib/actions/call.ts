/**
 * One way for client components to call a server action. A server action
 * call can throw instead of returning: the browser lost its connection
 * (`TypeError: Failed to fetch`), the server answered with a 502 while it
 * restarts, or a tab left open across a deploy calls an action that no
 * longer exists. A plain `await` in an event handler then never resets the
 * busy state, so the button spins forever without a message. This helper
 * turns every such throw into a catalog key the form can show.
 *
 * Pure apart from the Next helpers, so it is unit-testable without a DOM.
 */
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";

import type { CatalogKey } from "@cloxa/i18n";

/** The tab runs an older build than the server: only a reload helps. */
export const APP_UPDATED_KEY = "errors.appUpdated" satisfies CatalogKey;
/** The request never reached the server (or its answer never came back). */
export const NO_CONNECTION_KEY = "errors.noConnection" satisfies CatalogKey;

export type ActionCall<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errorKey: CatalogKey };

/**
 * Runs `fn` and never rejects, except for Next's own navigation signals
 * (`redirect()`, `notFound()`), which must reach the router. The raw error
 * text is never returned: it can hold internal details and is not B1 Dutch.
 */
export async function callAction<T>(
  fn: () => Promise<T>,
  fallbackKey: CatalogKey,
): Promise<ActionCall<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, errorKey: actionErrorKey(error, fallbackKey) };
  }
}

/** Which message fits a thrown action call. */
export function actionErrorKey(error: unknown, fallbackKey: CatalogKey): CatalogKey {
  if (unstable_isUnrecognizedActionError(error)) return APP_UPDATED_KEY;
  if (isTypeError(error)) return NO_CONNECTION_KEY;
  return fallbackKey;
}

/** `fetch` rejects with a `TypeError` when the network is gone. */
function isTypeError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: unknown }).name === "TypeError"
  );
}
