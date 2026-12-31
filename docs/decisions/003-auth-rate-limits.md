# 003 — Auth rate limits (limiter v3)

**Status:** accepted · 2026-09-28

**Context.** Limiter v2 let strangers lock a known address out, counted successful email
links, and put every client with an unknown IP into one shared bucket.

**Decision.**

- `otp_request`: 3 per email + IP and 150 per IP per 15 min, plus 10 per email per hour.
- `otp_verify`: 5 failures per flow (email + nonce) and 200 per IP; no per-email
  ceiling. Guessing stays bounded: 5 tries per flow, and flows per email by
  `otp_request`.
- `link_verify`: failures only, 30 per IP per 15 min. Past 300 failures in 10 min, link
  sign-in pauses for everyone and people type the code from the same email instead.
- Unknown IP (`CLOXA_PROXY_MODE=none`, missing or bad header): IP rules are skipped.
- A second verified TOTP factor from a racing `confirmEnrolment` is unenrolled at once;
  `startEnrolment` also removes unverified factors, so abandoned attempts don't pile up.

**Amendment (2026-12-28).** The limits per IP were 20 and 30: person 21 of a team on one
Wi-Fi got no code and no word about it. They now fit a team of 100. With the limit of
the IP reached the screen says so ("dit netwerk"). That reveals nothing about an
address: every request counts for the IP, also one refused for its address. A TOTP check
that Supabase never answered is given back (`rpc_auth_attempt_undo`, one attempt at a
time). Session refreshes have a limit per IP in the proxy, in memory
(`lib/supabase/refresh-budget.ts`): 600 per 5 min, and 30 that Supabase refused for a
token whose signature we could not check. Tokens signed with a published key are checked
in our own server first; HS256 tokens cannot be, so those only have the limit.

**Accepted risk.** A stranger rotating IPs can still use up an address's 10 requests per
hour (a sent code keeps working); anyone can trigger the link pause (codes still work).
The limiter only sees calls through our server actions. A direct call to Supabase Auth
with the publishable key skips it and meets only the hosted Auth limits (deploy.md §3).
