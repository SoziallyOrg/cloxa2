# 019: What a kiosk shows

**Status:** accepted · 2026-12-27 · amends [005](005-kiosk.md)

**Context.** ADR 005 kept every hour off the tablet. The owner knows a kiosk at another
employer where everyone sees who is working and, after a code, their own day. That helps
people who never open the app, but the tablet may also hang where customers stand.

**Decision.** Two settings per tablet (`kiosk_devices`), by an owner or admin with fresh
MFA, audited (`kiosk.display_changed`):

- `roster_view`: `names` (the default since 2026-12-29: customers can stand in front of
  it, GDPR art. 25), `status` (who is working or on a break) or `times` (also how long
  today).
- `show_own_hours` (default on): after a correct PIN the person sees today, this week
  and what needs a look (a clock that still runs after 16 hours, or a stop that came
  that late and was not corrected). It never says that all is well: it cannot know that
  a whole day is missing.

The database enforces it: `rpc_kiosk_board` and `rpc_kiosk_visit` leave out what the
tablet may not show. With `times` the board does hold the clock times of today's shifts:
whoever has the tablet's secret can read them, the screen shows only the total. Shifts
are worked out on the web server with `packages/domain`. A clock that runs for more than
16 hours gives no times on the start screen, in the database either. The tablet does not
know who should be there, so it never says who is absent.

The status is the person's, not the site's: someone of two sites who works at the other
one shows as working here too, like the clock buttons. Tablets paired before this change
get the defaults as well (no customer was live yet).

**Not done.** A birthday as the only code: colleagues know it and two people can share
it. Name plus a PIN of 4 to 6 digits stays; a person may choose a date they remember.

**Consequences.** `rpc_kiosk_roster` and `rpc_kiosk_status` stay for one release. The
employer has to tell the team what the tablet shows (the panel says so for times).
