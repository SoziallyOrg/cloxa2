# 006: Offline clocking

**Status:** accepted · 2026-09-28

**Context.** Construction sites, cellars and rural shops often have no signal. Today
`occurred_at = server_at` for every live event, so a clock-in that syncs two hours later
would be recorded two hours late. The law asks for an objective, reliable system
(`docs/legal-notes.md` §2), and a phone's clock can be wrong or changed.

**Decision**

- The PWA queues the clock action in IndexedDB, together with `client_captured_at` and
  an idempotency key. The employee sees "Bewaard op je toestel, wordt verstuurd zodra je
  verbinding hebt". The queue syncs on reconnect, when the app opens, and on a timer.
- On sync, `rpc_clock_offline` accepts `occurred_at = client_captured_at` only if all of
  these hold:
  - the time lies in `[server_at − 72 h, server_at]` (up to 5 minutes ahead counts as
    `server_at`)
  - it is later than the employee's latest effective event
  - the transition is valid
- Such events keep `source='app'` with `offline=true`. Both times are stored and
  chained, so the skew (`server_at − occurred_at`) is always visible.
- If an offline event doesn't fit (a later event exists, the transition is invalid, or
  it falls outside the window), it becomes a **correction request** automatically, with
  reason "Offline geregistreerd", and the manager decides. Nothing is lost and nothing
  is silently rewritten.
- Managers see offline events marked "offline" in the shift lists. A skew above 15
  minutes shows up in "Aandacht nodig".

**Hardening (after review).** An offline event synced more than
`settings.offline_max_skew_minutes` (default 240) after its captured time also becomes a
correction request (`offline_skew`), within the 72 h cap. "Aandacht nodig" keys the
delay item on the sync day (threshold 5 minutes) and lists employees with 3 or more
offline events in the week; managers see the delay on each offline shift.

**Amendment (2026-12-11): late events are recorded at sync time.** A late but otherwise
valid event (`offline_skew`: assigned site, nothing later than its captured time, valid
transition) used to become an `add` request only, so a clock-out synced hours late left
the shift open until a manager acted. Now `rpc_clock_offline` records it at the server
time (`offline = true`, `occurred_at = server_at`, the device time kept in
`client_captured_at`) and adds a pending `adjust` request of that event to the captured
time (`offline_reason = 'offline_skew'`). The answer stays `recorded` (old clients keep
working); `correction_id` and `reason` name the request, and a replay returns both. The
phone clock still never decides a recorded time without a manager, and nothing chained
is rewritten: approval appends a superseding correction. Invalid transitions, a later
event, an unassigned site and the 72 h window keep the `add` path. Beyond 20 pending
requests the event is recorded without the request. The queue syncs a whole offline
period oldest first, so entries queued behind a late one are recorded the same way, each
with its own adjust, even within the skew setting; "later" is judged by the device time
of late rows. A manager approves such a period oldest first (approval re-checks the
sequence).

**Amendment (2026-12-22): other pages without a connection.** The service worker keeps
only the clock screen. Opening or reloading another `/app` page without internet used to
end on the browser's own error page, which in the installed app has no way back; it now
goes to the kept clock screen, which says that there is no internet and when it was last
up to date (also on Wi-Fi without internet, where the browser itself says "online": a
screen older than a minute asks whether the server answers). So that screen has to be
current: after a press, a change by a manager, a press on the kiosk or another site, the
page asks the worker to fetch `/app` again and replace its copy. The worker never makes
a first copy that way (after sign-out there is none, and it stays so), an older answer
never replaces a newer one, one without the clock on it (a server error) replaces
nothing, and an answer that sends the person to the login removes the copy. Signing in
with the link from an e-mail removes it too: that way in skips the login page. The files
that copy needs are fetched without the login and only from `/_next/static/`, because
the page's data also holds text people typed. Nothing more is kept on the device. Left
over: a connection lost in the same second as the press still shows the screen from
before it. A refresh inside the app first checks that the server answers.

**Amendment (2026-12-28): the server is up, its database is not.** The kept clock screen
now also opens when the server answers `/app` with an error, and the error pages of
`/app` link to it (`/app?klok=bewaard`). An open `/app` tab refreshes itself only after
the worker fetched a clock screen with a clock on it, because `/healthz` does not see
the database. A phone clock up to 5 minutes ahead is accepted at the server time (the
audit log keeps `device_ahead_seconds`). Our server gives a call up after 8 seconds, but
Supabase may still finish it. The rule is one key, one answer: whichever of the live
press and its queued copy comes first counts. A live call that lands after the copy
became a request to the manager is refused. One that lands before the copy stands at its
own server time, at most the database's own time limits after the press.

**Consequences.** A determined employee could set their phone clock back while offline.
Every such event is marked and shows its sync delay, and the manager can correct it. For
orgs that want none of this, offline clocking can be switched off per organisation
(`settings.offline_clocking`, default on).
