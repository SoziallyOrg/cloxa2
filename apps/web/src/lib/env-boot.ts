import { ZodError } from "zod";

/**
 * Names of the env vars that failed validation, safe to log: never a value
 * and never zod's own message (which can echo input). Root-level checks have
 * no path; their messages are our own fixed text from env.server.ts.
 */
export function configIssueSummary(error: unknown): string[] | null {
  if (!(error instanceof ZodError)) return null;
  const names = error.issues.map((issue) =>
    issue.path.length > 0
      ? issue.path.join(".")
      : issue.code === "custom"
        ? issue.message
        : "(env)",
  );
  return [...new Set(names)];
}

/**
 * Validates the runtime env once at boot. A broken .env.production must stop
 * the container (so the deploy health check fails and the old image stays up)
 * instead of serving 500s on the first request that touches the env.
 */
export async function checkEnvAtBoot(
  load: () => Promise<unknown> = () => import("./env.server"),
  exit: (code: number) => never = (code) => process.exit(code),
): Promise<void> {
  try {
    await load();
  } catch (error) {
    const names = configIssueSummary(error);
    console.error(
      names
        ? `Invalid runtime config, check: ${names.join(", ")}`
        : "Invalid runtime config: the env could not be loaded",
    );
    exit(1);
  }
}
