import { combineChunks, stringFromBase64URL } from "@supabase/ssr";
import type { JWK, SupabaseClient } from "@supabase/supabase-js";

/**
 * Did Supabase really issue the (expired) access token in this cookie? Checked here,
 * without asking Supabase, before a refresh is spent on it.
 *
 * - `forged`: signed with a key id Supabase does publish, but not by that key.
 * - `genuine`: the signature is right.
 * - `unknown`: cannot be told here. That is every token of a project with the old
 *   shared secret (HS256: only Supabase can check those), one signed with a key that
 *   has been replaced, and all of them while the keys cannot be fetched. Those are
 *   limited per address instead (`refresh-budget.ts`).
 */
export type TokenProof = "genuine" | "forged" | "unknown";

type Claims = Pick<SupabaseClient["auth"], "getClaims">;

const BASE64_PREFIX = "base64-";

/** The access token in the session cookie (which may come in parts), or null. */
export async function sessionAccessToken(
  supabaseUrl: string,
  cookie: (name: string) => string | undefined,
): Promise<string | null> {
  // The name supabase-js gives it.
  const key = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  try {
    const raw = await combineChunks(key, cookie);
    if (!raw) return null;
    const json = raw.startsWith(BASE64_PREFIX)
      ? stringFromBase64URL(raw.slice(BASE64_PREFIX.length))
      : raw;
    const token = (JSON.parse(json) as { access_token?: unknown } | null)?.access_token;
    return typeof token === "string" ? token : null;
  } catch {
    return null;
  }
}

function headerOf(token: string): { alg: string; kid: string } | null {
  try {
    const header = JSON.parse(
      Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8"),
    ) as { alg?: unknown; kid?: unknown } | null;
    return typeof header?.alg === "string" && typeof header.kid === "string"
      ? { alg: header.alg, kid: header.kid }
      : null;
  } catch {
    return null;
  }
}

const KEYS_TTL_MS = 10 * 60_000;
/** A made-up key id must not make us fetch the keys for every request. */
const KEYS_RETRY_MS = 60_000;

/** Supabase's public signing keys, kept for a while. `fetchKeys` may throw. */
export function createSigningKeys(
  fetchKeys: () => Promise<readonly JWK[]>,
  now: () => number = Date.now,
): (kid: string) => Promise<JWK | null> {
  let keys: readonly JWK[] = [];
  let askedAt = Number.NEGATIVE_INFINITY;
  let asking: Promise<void> | null = null;

  return async (kid) => {
    const find = () => keys.find((key) => key.kid === kid) ?? null;
    const age = now() - askedAt;
    if (age > (find() ? KEYS_TTL_MS : KEYS_RETRY_MS)) {
      askedAt = now();
      asking = fetchKeys().then(
        (fresh) => {
          keys = fresh;
        },
        // The old keys stay good enough: at worst a token counts as unknown.
        () => undefined,
      );
    }
    await asking;
    return find();
  };
}

export async function proveToken(
  token: string | null,
  signingKey: (kid: string) => Promise<JWK | null>,
  auth: Claims,
): Promise<TokenProof> {
  const header = token === null ? null : headerOf(token);
  if (token === null || header === null || header.alg.startsWith("HS"))
    return "unknown";
  const key = await signingKey(header.kid);
  if (key === null) return "unknown";
  try {
    // With the key given and an explicit token, auth-js checks it without any call.
    const { data, error } = await auth.getClaims(token, {
      allowExpired: true,
      jwks: { keys: [key] },
    });
    if (data) return "genuine";
    return error?.name === "AuthInvalidJwtError" ? "forged" : "unknown";
  } catch {
    // An algorithm auth-js does not know, or one that does not fit the key.
    return "unknown";
  }
}
