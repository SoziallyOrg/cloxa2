import type { NextRequest } from "next/server";

import { turnstileAllowedOn, turnstileEnabled } from "./lib/auth/turnstile-config";
import { buildSecurityHeaders } from "./lib/security/headers";
import {
  applyNoStore,
  applySecurityHeaders,
  forwardedRequestHeaders,
} from "./lib/security/proxy-headers";
import { updateSession } from "./lib/supabase/proxy";

function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export async function proxy(request: NextRequest) {
  const nonce = generateNonce();
  const isDev = process.env["NODE_ENV"] !== "production";
  const supabaseUrl = process.env["NEXT_PUBLIC_SUPABASE_URL"] ?? "";

  // Cloudflare is allowed only on the pilot form, never on staff pages.
  const turnstile =
    turnstileAllowedOn(request.nextUrl.pathname) &&
    turnstileEnabled({
      siteKey: process.env["TURNSTILE_SITE_KEY"],
      secretKey: process.env["TURNSTILE_SECRET_KEY"],
    });

  const securityHeaders = buildSecurityHeaders({
    nonce,
    isDev,
    supabaseUrl,
    turnstile,
  });
  const csp = securityHeaders["Content-Security-Policy"] ?? "";

  // Built lazily: a session refresh rewrites the request cookies first.
  const response = await updateSession(request, () =>
    forwardedRequestHeaders(request.headers, nonce, csp),
  );

  applyNoStore(response, request.nextUrl.pathname);
  return applySecurityHeaders(response, securityHeaders);
}

export const config = {
  // /healthz (Docker and deploy) and /healthz/diep (outside monitor) are probes: no
  // session lookup, no headers to add.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|healthz$|healthz/diep$).*)"],
};
