import type { Instrumentation } from "next";

/**
 * Server errors go to Sozially HQ (see lib/monitoring). Node runtime only;
 * a no-op when HQ_EVENTS_URL / HQ_EVENTS_SECRET are not set.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env["NEXT_RUNTIME"] !== "nodejs") return;
  const { reportServerError } = await import("./lib/monitoring/report");
  reportServerError({ error, routePath: context.routePath, method: request.method });
};
