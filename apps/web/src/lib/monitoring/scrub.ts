/**
 * Pure scrubbing for error reports to HQ. Allow-list by construction: the
 * report only ever contains the fields built here, and the free-text message
 * is cleaned hard (when in doubt it is dropped). Field rules mirror HQ's
 * strict schema: an unknown or invalid value is omitted, never sent as null.
 */

const MAX_MESSAGE = 300;
const MAX_ROUTE = 200;

const METHODS: readonly string[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
];
const ENVIRONMENTS: readonly string[] = ["production", "staging", "development"];

const PATTERNS: readonly RegExp[] = [
  // JWT-like: three base64url parts, the first starting with eyJ.
  /\beyJ[\w-]*\.[\w-]+\.[\w-]*/g,
  /[^\s@<>()"'`]+@[^\s@<>()"'`]+\.[^\s@<>()"'`]+/g,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/g,
  // IPv6-ish: at least three hex groups separated by colons.
  /(?:\b[0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}\b/gi,
  // Provider-prefixed keys (sb_secret_..., sk_live_..., ghp_...).
  /\b(?:sb|sk|pk|rk|ghp|gho|xox[abp])[_-][\w-]{8,}/gi,
  // Any long unbroken token (keys, hashes, base64 blobs).
  /[A-Za-z0-9_+/=-]{24,}/g,
  // Long digit runs (phone, account and national numbers, ids).
  /\d{6,}/g,
];

export function scrubMessage(message: unknown): string {
  if (typeof message !== "string") return "";
  // Query strings and anything after them may carry tokens or names.
  let text = message.split("?")[0] ?? "";
  for (const pattern of PATTERNS) text = text.replace(pattern, "[x]");
  // Control characters become a space, so two words never fuse into one.
  text = text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > MAX_MESSAGE) text = `${text.slice(0, MAX_MESSAGE - 1)}…`;
  // Nothing left but redactions: no value in sending it.
  return /[A-Za-z]{3}/.test(text.replace(/\[x\]/g, "")) ? text : "";
}

/** The route template (`/manage/medewerker/[id]`), never a real URL. */
export function scrubRoute(routePath: unknown): string {
  if (typeof routePath !== "string") return "";
  const path = routePath.split(/[?#]/)[0] ?? "";
  return /^\/[\w\-./[\]()@]*$/.test(path) && path.length <= MAX_ROUTE ? path : "";
}

export function scrubMethod(method: unknown): string {
  if (typeof method !== "string") return "";
  const upper = method.toUpperCase();
  return METHODS.includes(upper) ? upper : "";
}

export function scrubDigest(digest: unknown): string {
  return typeof digest === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(digest)
    ? digest
    : "";
}

export function scrubErrorName(name: unknown): string {
  return typeof name === "string" && /^[\w$.]{1,80}$/.test(name) ? name : "Error";
}

export function scrubRelease(release: unknown): string {
  return typeof release === "string" && /^[A-Za-z0-9_.+-]{1,40}$/.test(release)
    ? release
    : "";
}

/** First candidate (e.g. CLOXA_ENV, then NODE_ENV) that HQ knows; "" otherwise. */
export function scrubEnvironment(candidates: readonly unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const value = candidate.trim().toLowerCase();
    if (ENVIRONMENTS.includes(value)) return value;
  }
  return "";
}

export interface ServerErrorInput {
  error: unknown;
  routePath?: unknown;
  method?: unknown;
}

export interface ReportData {
  route?: string;
  method?: string;
  digest?: string;
  errorName?: string;
  message?: string;
  release?: string;
  environment?: string;
}

export function buildReportData(
  input: ServerErrorInput,
  meta: { release?: unknown; environments?: readonly unknown[] },
): ReportData {
  const error = (
    typeof input.error === "object" && input.error !== null ? input.error : {}
  ) as {
    name?: unknown;
    digest?: unknown;
  };
  // No message: free text can carry a name no pattern catches. The digest
  // finds the full error in the server's own log.
  const fields: Record<Exclude<keyof ReportData, "message">, string> = {
    route: scrubRoute(input.routePath),
    method: scrubMethod(input.method),
    digest: scrubDigest(error.digest),
    errorName: scrubErrorName(error.name),
    release: scrubRelease(meta.release),
    environment: scrubEnvironment(meta.environments ?? []),
  };
  // Empty fields are left out entirely; HQ rejects null and unknown keys.
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== ""),
  ) as ReportData;
}

/**
 * Handled operational failures that HQ hears about (`reportOpsFailure`). A
 * fixed list, so the route never carries anything but a known word.
 */
export const OPS_FAILURE_KINDS = [
  "otp_request",
  "invite_delivery",
  "export_integrity",
  "pilot_mail",
  "turnstile",
  "chain_integrity",
] as const;

export type OpsFailureKind = (typeof OPS_FAILURE_KINDS)[number];

/**
 * An error code (`over_email_send_rate_limit`, `EAUTH`, `http_503`) or
 * `unknown`. Letters, digits and underscores only, so an address, uuid or IP
 * can never pass (no `@`, `-`, `.` or `:`), and no run of 4+ digits (ids,
 * phone numbers); status codes have 3.
 */
export function scrubOpsCode(code: unknown): string {
  if (typeof code === "number" && Number.isInteger(code)) code = String(code);
  return typeof code === "string" && /^\w{1,64}$/.test(code) && !/\d{4,}/.test(code)
    ? code
    : "unknown";
}

/** The `job_failed` payload for an ops failure: route `/ops/<kind>`, the code as errorName. */
export function buildOpsReportData(
  kind: OpsFailureKind,
  code: unknown,
  meta: { release?: unknown; environments?: readonly unknown[] },
): ReportData {
  const fields: Pick<ReportData, "route" | "errorName" | "release" | "environment"> = {
    route: OPS_FAILURE_KINDS.includes(kind) ? `/ops/${kind}` : "/ops/unknown",
    errorName: scrubOpsCode(code),
    release: scrubRelease(meta.release),
    environment: scrubEnvironment(meta.environments ?? []),
  };
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== ""),
  ) as ReportData;
}
