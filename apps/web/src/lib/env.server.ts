import "server-only";

import { z } from "zod";

import { proxyModeSetting, type ProxyMode } from "./auth/hash";
import { turnstileEnabled } from "./auth/turnstile-config";
import { publicEnv } from "./env";
import { hqEventsSecretSchema, hqEventsUrlSchema } from "./monitoring/config";
import {
  DEV_UNSIGNED_KEY_ID,
  KEY_ID_PATTERN,
  parseSigningKey,
  parseVerifyKeys,
} from "./exports/signing";

/**
 * Server-only env vars, including secrets. Importing this module from a
 * client component fails the build (see the `server-only` package).
 */
const serverSchema = z
  .object({
    SUPABASE_SECRET_KEY: z.string().min(1),
    CLOXA_SITE_URL: z.url(),
    /** HMAC key for the email and IP hashes sent to the attempt limiter. */
    AUTH_HASH_PEPPER: z.string().min(32),
    /** HMAC key for Cloxa's own signed cookies (login flow, org choice, activity). */
    FLOW_COOKIE_SECRET: z.string().min(32),
    /**
     * Which header carries the client IP: `vercel`, `append:<n>` or `none`.
     * Required in production; `none` when unset elsewhere.
     */
    CLOXA_PROXY_MODE: z
      .string()
      .optional()
      .transform((value, context): ProxyMode => {
        const mode = proxyModeSetting(value, process.env.NODE_ENV === "production");
        if (!mode) {
          context.addIssue({
            code: "custom",
            message:
              "CLOXA_PROXY_MODE must be vercel, none or append:<n> (required in production)",
          });
          return z.NEVER;
        }
        return mode;
      }),
    /** Cloudflare Turnstile on the pilot form only (never staff login); on only when both keys are set. */
    TURNSTILE_SITE_KEY: z.string().min(1).optional(),
    TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
    /**
     * Ed25519 private key that signs exports: a PKCS8 PEM, base64-encoded.
     * Required in production; elsewhere an ephemeral `dev-unsigned` key is used.
     */
    EXPORT_SIGNING_KEY: z
      .string()
      .min(1)
      .optional()
      .refine((value) => value === undefined || parseSigningKey(value) !== null, {
        message: "EXPORT_SIGNING_KEY must be a base64-encoded PKCS8 PEM Ed25519 key",
      }),
    /** Published next to the public key, so verifiers pick the right one. */
    EXPORT_SIGNING_KEY_ID: z
      .string()
      .regex(KEY_ID_PATTERN)
      .refine((value) => value !== DEV_UNSIGNED_KEY_ID, {
        message: `EXPORT_SIGNING_KEY_ID cannot be ${DEV_UNSIGNED_KEY_ID}`,
      })
      .optional(),
    /**
     * Retired public keys that still verify older exports: a JSON list of
     * `{kid, publicKeyJwk}` (Ed25519 JWK). Published next to the current key.
     */
    EXPORT_VERIFY_KEYS: z
      .string()
      .min(1)
      .optional()
      .refine((value) => value === undefined || parseVerifyKeys(value) !== null, {
        message: "EXPORT_VERIFY_KEYS must be a JSON list of {kid, publicKeyJwk}",
      }),
    /**
     * Notification to the operator for each new pilot request (Hostinger SMTP).
     * Optional as a group: without it requests are only stored.
     */
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    SMTP_FROM: z.string().min(3).optional(),
    OPERATOR_EMAIL: z.email().optional(),
    /** Error reports to Sozially HQ (server only). Both or neither. */
    HQ_EVENTS_URL: hqEventsUrlSchema.optional(),
    HQ_EVENTS_SECRET: hqEventsSecretSchema.optional(),
  })
  // Half a mail config is a mistake, not a way to switch it off.
  .refine(
    (value) => {
      const set = [
        value.SMTP_HOST,
        value.SMTP_PORT,
        value.SMTP_USER,
        value.SMTP_PASSWORD,
        value.SMTP_FROM,
        value.OPERATOR_EMAIL,
      ].filter((entry) => entry !== undefined).length;
      return set === 0 || set === 6;
    },
    {
      message:
        "Set all of SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM and OPERATOR_EMAIL, or none",
    },
  )
  // Half a reporting config is a mistake in production; elsewhere it just stays off.
  .refine(
    (value) =>
      process.env.NODE_ENV !== "production" ||
      (value.HQ_EVENTS_URL === undefined) === (value.HQ_EVENTS_SECRET === undefined),
    { message: "Set both HQ_EVENTS_URL and HQ_EVENTS_SECRET, or neither" },
  )
  // Half a Turnstile config is a mistake, not a way to switch it off.
  .refine(
    (value) =>
      (value.TURNSTILE_SITE_KEY === undefined) ===
      (value.TURNSTILE_SECRET_KEY === undefined),
    { message: "Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither" },
  )
  .refine(
    (value) =>
      (value.EXPORT_SIGNING_KEY === undefined) ===
      (value.EXPORT_SIGNING_KEY_ID === undefined),
    { message: "Set both EXPORT_SIGNING_KEY and EXPORT_SIGNING_KEY_ID, or neither" },
  )
  .refine(
    (value) =>
      process.env.NODE_ENV !== "production" || value.EXPORT_SIGNING_KEY !== undefined,
    {
      message:
        "EXPORT_SIGNING_KEY and EXPORT_SIGNING_KEY_ID are required in production",
    },
  )
  // One key per purpose: a leaked pepper must not forge cookies, and the
  // Supabase key never doubles as a signing key.
  .refine(
    (value) =>
      new Set([
        value.SUPABASE_SECRET_KEY,
        value.AUTH_HASH_PEPPER,
        value.FLOW_COOKIE_SECRET,
      ]).size === 3,
    {
      message:
        "SUPABASE_SECRET_KEY, AUTH_HASH_PEPPER and FLOW_COOKIE_SECRET must differ",
    },
  );

const serverOnlyEnv = serverSchema.parse({
  SUPABASE_SECRET_KEY: process.env["SUPABASE_SECRET_KEY"],
  CLOXA_SITE_URL: process.env["CLOXA_SITE_URL"],
  AUTH_HASH_PEPPER: process.env["AUTH_HASH_PEPPER"],
  FLOW_COOKIE_SECRET: process.env["FLOW_COOKIE_SECRET"],
  CLOXA_PROXY_MODE: process.env["CLOXA_PROXY_MODE"],
  TURNSTILE_SITE_KEY: process.env["TURNSTILE_SITE_KEY"] || undefined,
  TURNSTILE_SECRET_KEY: process.env["TURNSTILE_SECRET_KEY"] || undefined,
  EXPORT_SIGNING_KEY: process.env["EXPORT_SIGNING_KEY"] || undefined,
  EXPORT_SIGNING_KEY_ID: process.env["EXPORT_SIGNING_KEY_ID"] || undefined,
  EXPORT_VERIFY_KEYS: process.env["EXPORT_VERIFY_KEYS"] || undefined,
  SMTP_HOST: process.env["SMTP_HOST"] || undefined,
  SMTP_PORT: process.env["SMTP_PORT"] || undefined,
  SMTP_USER: process.env["SMTP_USER"] || undefined,
  SMTP_PASSWORD: process.env["SMTP_PASSWORD"] || undefined,
  SMTP_FROM: process.env["SMTP_FROM"] || undefined,
  OPERATOR_EMAIL: process.env["OPERATOR_EMAIL"] || undefined,
  HQ_EVENTS_URL: process.env["HQ_EVENTS_URL"] || undefined,
  HQ_EVENTS_SECRET: process.env["HQ_EVENTS_SECRET"] || undefined,
});

export const env = {
  ...publicEnv,
  ...serverOnlyEnv,
  TURNSTILE_ENABLED: turnstileEnabled({
    siteKey: serverOnlyEnv.TURNSTILE_SITE_KEY,
    secretKey: serverOnlyEnv.TURNSTILE_SECRET_KEY,
  }),
};

// Once per process (this module can be evaluated in more than one bundle).
const warned = Symbol.for("cloxa.proxyModeNoneWarned");
const flags = globalThis as { [warned]?: boolean };
if (env.CLOXA_PROXY_MODE.kind === "none" && !flags[warned]) {
  flags[warned] = true;
  console.warn(
    "CLOXA_PROXY_MODE=none: client IPs are unknown, so the per-IP auth limits are off",
  );
}
