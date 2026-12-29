// For an uptime monitor outside our own server: does the database answer, and did the
// nightly jobs do their work? /healthz deliberately knows neither, so a paused database
// must not take the container down. The answer is one word without details: which job it
// is, is in cron.job_run_details (docs/deploy.md section 9).
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/** Anyone may open this address, so the database is asked at most once a minute. */
const KEEP_MS = 60_000;
const TIMEOUT_MS = 5_000;

let last: { at: number; ok: Promise<boolean> } | null = null;

async function ask(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { health } = await import("@cloxa/db");
    const { createAnonClient } = await import("@/lib/supabase/server");
    const tooLate = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), TIMEOUT_MS);
    });
    return await Promise.race([health(createAnonClient()), tooLate]);
  } catch {
    // Nothing logged: the monitor tells the owner, and it asks again every minute.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(): Promise<Response> {
  const now = Date.now();
  // The promise is kept, not the result: requests at the same moment share one question.
  if (last === null || now - last.at >= KEEP_MS) last = { at: now, ok: ask() };
  const ok = await last.ok;
  return Response.json(
    { status: ok ? "ok" : "fout" },
    { status: ok ? 200 : 503, headers },
  );
}
