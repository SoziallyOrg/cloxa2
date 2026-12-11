/**
 * Request headers forwarded to the app. Next.js reads the nonce from the
 * *request* CSP header to stamp it on its own inline scripts; without this,
 * 'strict-dynamic' blocks them in production.
 */
export function forwardedRequestHeaders(
  incoming: Headers,
  nonce: string,
  contentSecurityPolicy: string,
): Headers {
  const headers = new Headers(incoming);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", contentSecurityPolicy);
  return headers;
}

/**
 * Stamps the central security headers on whatever response the proxy
 * produced (pass-through, redirect, refreshed session cookies), overwriting
 * anything weaker set earlier.
 */
export function applySecurityHeaders<T extends { headers: Headers }>(
  response: T,
  securityHeaders: Record<string, string>,
): T {
  for (const [key, value] of Object.entries(securityHeaders)) {
    response.headers.set(key, value);
  }
  return response;
}

/**
 * Areas where responses are per user or carry auth cookies. A shared cache
 * (CDN, reverse proxy) must never store them: the Supabase auth library sets
 * no-store itself only on the one response that rewrites cookies, which Server
 * Components, Server Actions and Route Handlers cannot pass on through
 * `next/headers`. So the proxy sets it centrally for every request here.
 */
const NO_STORE_PREFIXES = [
  "/app",
  "/manage",
  "/kiosk",
  "/auth",
  "/login",
  "/kies-organisatie",
  "/geen-toegang",
  "/mijn-gegevens",
  "/start",
] as const;

export function isNoStorePath(pathname: string): boolean {
  return NO_STORE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function applyNoStore<T extends { headers: Headers }>(
  response: T,
  pathname: string,
): T {
  if (isNoStorePath(pathname)) {
    response.headers.set("Cache-Control", "private, no-store");
  }
  return response;
}
