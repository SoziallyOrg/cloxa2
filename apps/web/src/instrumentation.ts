import type { Instrumentation } from "next";

/**
 * Fail fast on a broken runtime env: the server exits at boot (non-zero), so
 * the container never turns healthy and the deploy keeps the old image.
 * Dot access on NEXT_RUNTIME so the bundler drops this branch outside Node.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { checkEnvAtBoot } = await import("./lib/env-boot");
  await checkEnvAtBoot();
}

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
