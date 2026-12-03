import { z } from "zod";

/** http is only fine on this machine or inside a private network (tailnet, docker). */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1" || h === "host.docker.internal") return true;
  if (h.endsWith(".ts.net")) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** Reporting to Sozially HQ. Server only: never a NEXT_PUBLIC_ variable. */
export const hqEventsUrlSchema = z.url().refine(
  (value) => {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && isPrivateHost(url.hostname);
  },
  {
    message:
      "HQ_EVENTS_URL must be https (http only for localhost or a private network)",
  },
);

export const hqEventsSecretSchema = z.string().min(32);

export interface HqConfig {
  url: string;
  secret: string;
}

/** Null (reporting off) unless both values are present and valid. */
export function readHqConfig(
  source: Record<string, string | undefined>,
): HqConfig | null {
  const url = hqEventsUrlSchema.safeParse(source["HQ_EVENTS_URL"]);
  const secret = hqEventsSecretSchema.safeParse(source["HQ_EVENTS_SECRET"]);
  return url.success && secret.success ? { url: url.data, secret: secret.data } : null;
}
