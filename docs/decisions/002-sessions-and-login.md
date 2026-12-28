# 002 — Sessions and login per role

**Status:** accepted · 2026-09-28

**Context.** Many users are seniors or not comfortable with technology. Forcing a fresh
login every day on their own phone makes them give up or share accounts. Managers,
though, can see personal data for the whole team.

**Decision**

- **Employees:** passwordless login with an emailed code (6 to 8 digits, set in
  Supabase) or magic link, and a long session on their own device. The Supabase refresh
  token rotates, with a 30-day timebox.
- **Owners, admins and managers:** always `aal2` (TOTP or passkey). The app also
  enforces a 30-minute idle timeout and a 12-hour absolute limit, and re-verifying MFA
  restores access. The rule is enforced in RLS as well, through the `aal` claim.
- **Kiosk (a shared tablet at the entrance):** no personal sessions at all. The device
  token is bound to one site, and employees identify with a PIN or badge (Phase 3).

**Amendment (2026-12-28).**

- Only `proxy.ts` refreshes a session. The login cookies go only when Supabase says that
  the session is over. After a 429, a 5xx or a timeout they stay, the page shows the
  normal error view (never `/login`) and nothing is readable meanwhile
  (`lib/supabase/session-refresh.ts`).
- Moving between pages in `/manage` sends only data requests, which look the same as an
  automatic refresh. So the page reports a click or key press itself, at most every 3
  minutes (`POST /manage/actief`); automatic refreshes still do not count.

**Consequences.**

- Supabase session settings are global, so the stricter manager limits live in app code
  and must be covered by tests.
- A lost employee phone keeps working for up to 30 days unless it is revoked. The
  manager gets a "sign out everywhere" action for that employee.
- Privileged access also needs the token's session to still exist
  (`private.has_fresh_mfa`, P45), so sign-out everywhere ends it at once; `/manage` asks
  `rpc_am_privileged` and sends a signed-out manager to `/auth/afgemeld`.
