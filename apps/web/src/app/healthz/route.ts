// Liveness/readiness probe for the Docker HEALTHCHECK and the deploy
// workflow. No DB, no auth, no PII, so it stays cheap. It does load the
// validated runtime env: a broken .env.production must fail the health check
// (503) instead of passing while every real page errors. The body never says
// which variable is wrong; the boot log does (lib/env-boot.ts).
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET(): Promise<Response> {
  try {
    await import("@/lib/env.server");
  } catch {
    return Response.json({ status: "config" }, { status: 503, headers });
  }
  return Response.json({ status: "ok" }, { headers });
}
