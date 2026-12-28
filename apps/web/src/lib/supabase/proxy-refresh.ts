import type { JWK, SupabaseClient } from "@supabase/supabase-js";

import { ipLimiterKey } from "@/lib/auth/hash";

import { fetchWithTimeout } from "./fetch";
import { createRefreshBudget, type RefreshBudget } from "./refresh-budget";
import {
  readAnswer,
  refreshVerdict,
  SESSION_IS_OVER,
  type RefreshAnswer,
  type SendRefresh,
} from "./session-refresh";
import {
  createSigningKeys,
  proveToken,
  sessionAccessToken,
  type TokenProof,
} from "./token-proof";

/**
 * Session refreshes happen in the proxy only: it sees every request first, and it is
 * the one place that can both write the cookies and hand them to the page.
 */

const budget = createRefreshBudget();
const inFlight = new Map<string, Promise<RefreshAnswer>>();

export interface RefreshOnceInput {
  /** The request's body: it holds the refresh token. */
  readonly key: string;
  /** The client's limiter key, or null when unknown (then there is no limit per address). */
  readonly address: string | null;
  readonly prove: () => Promise<TokenProof>;
  readonly send: () => Promise<RefreshAnswer>;
}

/** Throws when there is no answer, also when this address has had enough for now. */
export async function refreshOnce(
  { key, address, prove, send }: RefreshOnceInput,
  limits: RefreshBudget = budget,
): Promise<RefreshAnswer> {
  // A page asks for several things at once, all with the same expired session.
  const running = inFlight.get(key);
  if (running) return running;

  const work = async (): Promise<RefreshAnswer> => {
    const proof = await prove();
    if (proof === "forged") return SESSION_IS_OVER;
    const settle =
      address === null ? () => undefined : limits.take(address, proof === "genuine");
    if (settle === null) throw new Error("refresh_budget_spent");
    try {
      const answer = await send();
      settle(refreshVerdict(answer));
      return answer;
    } catch (error) {
      settle("unanswered");
      throw error;
    }
  };
  const started = work().finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

let signingKey: ReturnType<typeof createSigningKeys> | null = null;

export interface ProxyRefreshInput {
  readonly supabaseUrl: string;
  readonly publishableKey: string;
  readonly clientIp: string | null;
  readonly cookie: (name: string) => string | undefined;
  /** The client this refresh is for; it exists by the time a refresh is sent. */
  readonly auth: () => Pick<SupabaseClient["auth"], "getClaims">;
}

export function proxyRefresh(input: ProxyRefreshInput): SendRefresh {
  const { supabaseUrl, publishableKey, clientIp, cookie, auth } = input;
  const send = fetchWithTimeout();
  signingKey ??= createSigningKeys(async () => {
    const response = await send(`${supabaseUrl}/auth/v1/.well-known/jwks.json`, {
      headers: { apikey: publishableKey },
    });
    if (!response.ok) throw new Error("jwks_unavailable");
    const { keys } = (await response.json()) as { keys?: unknown };
    return Array.isArray(keys) ? (keys as JWK[]) : [];
  });
  const keyFor = signingKey;

  return (url, init) =>
    refreshOnce({
      key: String(init.body),
      address: ipLimiterKey(clientIp),
      prove: async () =>
        proveToken(await sessionAccessToken(supabaseUrl, cookie), keyFor, auth()),
      send: async () => readAnswer(await send(url, init)),
    });
}
