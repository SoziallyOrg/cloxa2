/*
 * Cloxa employee app service worker (ADR 006). Deliberately small: it only
 * keeps the /app shell (the last /app page and its static assets) so the
 * clock screen opens without a connection. Clock actions made offline are
 * queued in IndexedDB by the page itself, never here.
 *
 * Never cached: API calls, auth, server actions, RSC payloads, other pages.
 * Another /app page opened without a connection leads back to the clock screen.
 * Everything is network-first, so a connected device always gets fresh
 * pages and code; the cache is only the fallback: without a connection, when the
 * server answers with an error (its database is away), or when an error page asks
 * for it by name (`/app?klok=bewaard`).
 *
 * The kept clock screen follows the clock: after a press, a change by a manager
 * or another site the page asks for a new copy ("renew-shell"). Otherwise
 * somebody at work would be offered "Start werk" once the connection is gone.
 *
 * XSS persistence: a script injected into /app could register or poison this
 * worker's cache and keep running offline after the bug is fixed. Limits:
 * the worker only caches same-origin 200 responses from the network (never
 * anything a page writes or sends), it is network-first so a connected device
 * replaces a poisoned copy on the next visit, the nonce CSP (worker-src 'self')
 * stops foreign worker scripts, and bumping CACHE drops every old cache on
 * activate. If an XSS in /app is ever found, bump CACHE as part of the fix.
 */
// Keep in sync with SHELL_CACHE in src/lib/offline/browser.ts (the login page
// clears it after sign-out).
const CACHE = "cloxa-shell-v1";
const SHELL_PATH = "/app";
// `/app?klok=bewaard`: the kept clock screen on request, from an error page. Keep in
// sync with SAVED_CLOCK_PATH in src/lib/offline/browser.ts.
const SAVED_PARAM = "klok";
const SAVED_VALUE = "bewaard";
// A server that is up but gets no answer itself takes a while to say so.
const RENEW_TIMEOUT_MS = 30_000;
// On every clock screen (src/app/app/(klok)/page.tsx), never on its loading screen.
const CLOCK_MARK = "data-clock-screen";

// No warm-up fetch here: it could finish after sign-out cleared the cache and
// put the previous employee's screen back (ADR 006). The shell is cached by
// clockScreen on the first visit through the worker.
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name !== CACHE).map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

function isShellNavigation(request, url) {
  return request.mode === "navigate" && url.pathname === SHELL_PATH;
}

function isOtherAppNavigation(request, url) {
  return request.mode === "navigate" && url.pathname.startsWith(`${SHELL_PATH}/`);
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/branding/")
  );
}

// Only a real 200 page or asset: never a redirect to /login or an error.
function isReal(response) {
  return response.ok && !response.redirected && response.type === "basic";
}

// A redirect comes back unfollowed, as "opaqueredirect": nobody is signed in here
// any more, or somebody without a clock.
function isSentAway(response) {
  return response.type === "opaqueredirect";
}

// Every request for the clock screen has its turn, so an older answer that comes
// in late never replaces a newer one.
let turns = 0;
let settledTurn = 0;

/**
 * Keeps the clock screen this answer brought, or forgets the old one when it
 * sent the person away. False when it brought no clock: a server error, or a page
 * that failed halfway, which is still a 200. `cache` is opened before the request:
 * when signing out deletes the cache meanwhile, this writes to the deleted one and
 * nothing comes back.
 */
async function settleShell(cache, response, turn) {
  const forget = isSentAway(response);
  if (!forget) {
    if (!isReal(response)) return false;
    // All of it first: an answer that breaks off halfway takes no turn.
    if (!(await response.clone().text()).includes(CLOCK_MARK)) return false;
  }
  // Late: a newer answer has been here already.
  if (turn < settledTurn) return true;
  settledTurn = turn;
  if (forget) await cache.delete(SHELL_PATH);
  else await cache.put(SHELL_PATH, response);
  return true;
}

// The server itself, or the proxy in front of it while it restarts, failed.
function isServerError(response) {
  return response.status >= 500;
}

async function clockScreen(event, url) {
  const cache = await caches.open(CACHE);
  if (url.searchParams.get(SAVED_PARAM) === SAVED_VALUE) {
    const kept = await cache.match(SHELL_PATH);
    if (kept) return kept;
  }
  const turn = ++turns;
  try {
    const response = await fetch(event.request);
    if (isServerError(response)) {
      // Presses on the kept screen wait on the device until the server is back.
      const kept = await cache.match(SHELL_PATH);
      if (kept) return kept;
    }
    // With a question in the address (`?locatie=kiezen`) it is another screen.
    // Kept in the background: the page shows while it comes in.
    if (url.search === "" || isSentAway(response)) {
      event.waitUntil(settleShell(cache, response.clone(), turn));
    }
    return response;
  } catch (error) {
    const kept = await cache.match(SHELL_PATH);
    if (kept) return kept;
    throw error;
  }
}

/**
 * Files (scripts, styles, fonts) the page names, also inside its data. That data holds
 * texts people typed too: "/_next/static/../../mijn-gegevens" is no file but another
 * page, so the address counts as the browser resolves it.
 */
function filesIn(html) {
  const named = html.match(/\/_next\/static\/[^"'\\\s<>)]+/g) ?? [];
  const files = named
    .map((path) => new URL(path, self.location.origin))
    .filter(isStaticAsset);
  return [...new Set(files.map((url) => url.pathname + url.search))];
}

async function keepFile(cache, path) {
  if (await cache.match(path)) return;
  // A file needs no login: nothing asked for here can ever act as the person.
  const response = await fetch(path, { credentials: "omit" });
  if (isReal(response)) await cache.put(path, response);
}

/**
 * Fetches the clock screen again and replaces the copy. Never a first copy: after
 * sign-out there is none, and it stays that way. Without a connection or a clock in
 * the answer this fails and the old copy stays.
 */
async function renewShell() {
  const cache = await caches.open(CACHE);
  if (!(await cache.match(SHELL_PATH))) return;
  const turn = ++turns;
  const response = await fetch(SHELL_PATH, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(RENEW_TIMEOUT_MS),
  });
  if (isReal(response)) {
    // After an update of Cloxa the new screen needs files this device may not
    // have yet: those first, or the copy would open without its buttons.
    const html = await response.clone().text();
    await Promise.all(filesIn(html).map((path) => keepFile(cache, path)));
  }
  if (!(await settleShell(cache, response, turn))) throw new Error("no_clock_screen");
}

// Uren, Vragen and Ik need a connection. Without one the installed app would end
// on the browser's own error page, with no way back: go to the kept clock
// screen instead, which says that there is no internet and how old it is.
async function networkOrClock(event) {
  try {
    const response = await fetch(event.request);
    // Newer than the kept clock screen may be: bring that up to date too.
    event.waitUntil(renewShell().catch(() => undefined));
    return response;
  } catch (error) {
    const cache = await caches.open(CACHE);
    if (await cache.match(SHELL_PATH)) return Response.redirect(SHELL_PATH, 302);
    throw error;
  }
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (isReal(response)) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const kept = await cache.match(request);
    if (kept) return kept;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isShellNavigation(request, url)) {
    event.respondWith(clockScreen(event, url));
  } else if (isOtherAppNavigation(request, url)) {
    event.respondWith(networkOrClock(event));
  } else if (isStaticAsset(url)) {
    event.respondWith(networkFirst(request));
  }
});

// The page only says that something changed; what is kept comes from the server.
self.addEventListener("message", (event) => {
  if (event.origin !== self.location.origin || event.data !== "renew-shell") return;
  event.waitUntil(
    renewShell().then(
      () => event.ports[0]?.postMessage(true),
      // No connection or a server error: the page asks again at its next refresh.
      () => event.ports[0]?.postMessage(false),
    ),
  );
});
