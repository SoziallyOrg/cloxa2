import { isAuthRateLimited } from "../auth/supabase-errors";

/**
 * What a failed session refresh may do to the login cookies.
 *
 * auth-js (2.120) calls a session dead after every refused refresh once the access
 * token has expired: also after a 429, a proxy's error page or a wrong API key. It
 * then deletes the cookies. All our refreshes leave from one server, so Supabase
 * being busy would log people out who did nothing wrong. After a 5xx or a lost
 * connection it keeps the cookies, but tries again for up to 30 seconds.
 *
 * So the refresh goes through here. Only when Supabase really says that the session
 * is over does auth-js get to hear that. Everything else becomes one 429, which
 * auth-js does not retry, and the deletion that follows is not carried out.
 */

type Fetch = typeof fetch;

const REFRESH_CALL = /\/auth\/v1\/token\?grant_type=refresh_token$/;

/** The answer of the auth server, read to the end. */
export interface RefreshAnswer {
  readonly status: number;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}

export type RefreshVerdict = "renewed" | "over" | "unanswered";

function jsonObject(body: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Reads an answer strictly: whatever is not clearly "over" keeps the login. */
export function refreshVerdict({ status, body }: RefreshAnswer): RefreshVerdict {
  const data = jsonObject(body);
  if (data === null) return "unanswered";
  if (status >= 200 && status < 300) {
    return typeof data["access_token"] === "string" ? "renewed" : "unanswered";
  }
  const code = data["code"] ?? data["error_code"];
  if (isAuthRateLimited({ status, code })) return "unanswered";
  // 400: refresh_token_not_found, refresh_token_already_used, session_expired, ...
  if (status === 400) return "over";
  // user_banned, user_not_found, session_not_found: only with Auth's own code. A 401
  // is about our API key, never about this person.
  const namesAReason = typeof code === "string" && code !== "";
  return namesAReason && (status === 403 || status === 404 || status === 422)
    ? "over"
    : "unanswered";
}

const UNANSWERED: RefreshAnswer = {
  status: 429,
  body: JSON.stringify({
    code: "over_request_rate_limit",
    message: "session refresh unanswered",
  }),
  headers: {},
};

/** What the auth server answers for a session that no longer exists. */
export const SESSION_IS_OVER: RefreshAnswer = {
  status: 400,
  body: JSON.stringify({
    code: "refresh_token_not_found",
    message: "session refresh refused",
  }),
  headers: {},
};

const API_VERSION_HEADER = "x-supabase-api-version";

export async function readAnswer(response: Response): Promise<RefreshAnswer> {
  const version = response.headers.get(API_VERSION_HEADER);
  return {
    status: response.status,
    body: await response.text(),
    headers: version ? { [API_VERSION_HEADER]: version } : {},
  };
}

/** Sends one refresh. A throw means: no answer. */
export type SendRefresh = (
  input: Parameters<Fetch>[0],
  init: RequestInit,
) => Promise<RefreshAnswer>;

export interface SessionKeeper {
  /** The client's `global.fetch`. */
  readonly fetch: Fetch;
  /** The cookies to write: none when they would only end a login nobody ended. */
  keep<C extends { readonly value: string }>(cookies: readonly C[]): readonly C[];
}

/** One per client, so one per request. */
export function sessionKeeper(send: Fetch, refresh: SendRefresh): SessionKeeper {
  let unanswered = false;

  return {
    async fetch(input, init) {
      if (typeof input !== "string" || !init || !REFRESH_CALL.test(input)) {
        return send(input, init);
      }
      let answer: RefreshAnswer;
      try {
        answer = await refresh(input, init);
      } catch {
        // Nothing logged: the error could carry request details.
        answer = UNANSWERED;
      }
      unanswered = refreshVerdict(answer) === "unanswered";
      const { status, body, headers } = unanswered ? UNANSWERED : answer;
      return new Response(body, {
        status,
        headers: { ...headers, "content-type": "application/json" },
      });
    },
    // A new login in the same request also removes left-over parts of the old
    // cookie; that one always sets values too.
    keep: (cookies) =>
      unanswered && cookies.every(({ value }) => value === "") ? [] : cookies,
  };
}
