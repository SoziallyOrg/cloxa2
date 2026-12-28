import { serverReachable } from "@/lib/net/refresh";

import { renewShellCopy } from "./browser";
import { withTimeout } from "./transport";

/** The worker gives up after 30 s; a worker the browser stopped never says anything. */
const ANSWER_TIMEOUT_MS = 35_000;

/**
 * Would refreshing `/app` bring a clock? `/healthz` only says that our server is up. When
 * the database behind it is away, a refresh replaces a working clock by an error page.
 * So the worker first fetches the clock screen for its own copy and looks whether there
 * is a clock on it. Without a worker or a copy there is nothing to ask and nothing to
 * fall back on: then only the server counts, as before.
 */
export async function clockLoads(): Promise<boolean> {
  if (!(await serverReachable())) return false;
  return (await withTimeout(renewShellCopy(), ANSWER_TIMEOUT_MS)) === true;
}
