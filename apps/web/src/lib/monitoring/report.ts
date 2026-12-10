import "server-only";

import { createHmac, randomUUID } from "node:crypto";

import { readHqConfig, type HqConfig } from "./config";
import {
  buildOpsReportData,
  buildReportData,
  type OpsFailureKind,
  type ReportData,
  type ServerErrorInput,
} from "./scrub";

/**
 * Server-side error and job reporting to Sozially HQ. Fire-and-forget: it
 * never throws and never delays a response. The payload is built only by
 * scrub.ts (route template, error name, digest; no message): no headers,
 * cookies, bodies or ids.
 */

export type HqEventName = "server_error" | "job_failed";

const MAX_BODY_BYTES = 16 * 1024;
const TIMEOUT_MS = 3000;

/** Simple token bucket: `perMinute` events per minute per process. */
export function createRateLimiter(perMinute: number, now: () => number = Date.now) {
  let tokens = perMinute;
  let last = now();
  return {
    take(): boolean {
      const t = now();
      tokens = Math.min(perMinute, tokens + ((t - last) / 60_000) * perMinute);
      last = t;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}

/** HMAC-SHA256 over `${timestamp}.${rawBody}`, as HQ verifies it. */
export function signBody(secret: string, timestamp: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}

export interface Deps {
  config?: HqConfig | null;
  fetch?: typeof fetch;
  now?: () => number;
  limiter?: { take(): boolean };
}

const defaultLimiter = createRateLimiter(30);
/** Its own bucket: a burst of handled failures never crowds out server errors. */
const opsLimiter = createRateLimiter(10);

export async function sendEvent(
  event: HqEventName,
  data: ReportData,
  deps: Deps = {},
): Promise<void> {
  try {
    const config = deps.config === undefined ? readHqConfig(process.env) : deps.config;
    if (!config) return;
    if (!(deps.limiter ?? defaultLimiter).take()) return;

    const now = deps.now ?? Date.now;
    const rawBody = JSON.stringify({
      id: randomUUID(),
      event,
      occurredAt: new Date(now()).toISOString(),
      data,
    });
    if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return;

    const timestamp = String(Math.floor(now() / 1000));
    const signature = signBody(config.secret, timestamp, rawBody);
    const response = await (deps.fetch ?? fetch)(config.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-timestamp": timestamp,
        "x-signature": signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // HQ answers 202 when accepted; any other non-2xx is logged by status only.
    if (!response.ok) console.warn(`HQ event not accepted (status ${response.status})`);
  } catch {
    // Never the error itself: it can carry a URL with a host name or a path.
    console.warn("HQ event could not be sent");
  }
}

function meta() {
  return {
    release: process.env["CLOXA_RELEASE"],
    environments: [process.env["CLOXA_ENV"], process.env["NODE_ENV"]],
  };
}

/** Report a server error; returns immediately. */
export function reportServerError(input: ServerErrorInput): void {
  void sendEvent("server_error", buildReportData(input, meta()));
}

/** Report a scheduled job that failed outside a request. */
export function reportJobFailed(job: string, error: unknown): void {
  void sendEvent(
    "job_failed",
    buildReportData({ error, routePath: `/job/${job}` }, meta()),
  );
}

/**
 * Report a handled operational failure (a mail that did not go out, an export
 * that failed its check, a broken chain): it reaches HQ as a `job_failed` on
 * route `/ops/<kind>` with only the error code. Never an id, address or text.
 */
export function reportOpsFailure(
  kind: OpsFailureKind,
  code: unknown,
  deps: Deps = {},
): Promise<void> {
  return sendEvent("job_failed", buildOpsReportData(kind, code, meta()), {
    limiter: opsLimiter,
    ...deps,
  });
}
