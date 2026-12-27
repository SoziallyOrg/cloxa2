# Cloxa — status

Updated 2026-12-27. Older decisions and rounds: `docs/history.md`.

## Goal & direction

- Belgian working-time registration for SMEs (later larger orgs). Factual registration
  only, simple enough for seniors. NL (nl-BE) only for now.
- Go live early 2027 with a pilot: request on cloxa.app, owner activates by hand
  (`pnpm ops`), no billing yet.
- Hosting: app on the owner's Hostinger VPS (Docker + Caddy, `docs/deploy.md`), DB on
  Supabase Frankfurt (Pro before real data), mail via Hostinger SMTP, everything on
  `cloxa.app`.

## Decisions (with the why)

- Look: identity D (`docs/design.md`, `docs/design/identity-d.png`), light mode only.
  The owner rejects anything that looks like an iPhone app or is fancy: business users,
  so minimal, calm, modern. No useless empty space on the right; a dropdown sits tight
  on its button.
- 2026-12-22: finished, checked work is pushed to the working branch without asking.
  Merging into main, deploys, anything hosted, paid or destructive: still ask. Batch
  commits into one push (CI minutes).
- 2026-12-15: agreed work runs phase after phase without asking; respect the RAM queue.
  The owner starts Docker himself.
- Managers may correct hours directly (ADR 010); employees get an in-app notice with
  "Klopt niet"; hours from before a leave date can be corrected for 30 days; the
  employee picker stays at 60 days (2026-12-10).
- Web first; phone-only work after the pilot. End of service = 30 days export access,
  then anonymise. A closed organization: names removed after 30 days, everything deleted
  after 1 year (lawyer to confirm).
- 2026-12-26: a closed preview on `preview.cloxa.app`, on the owner's existing server,
  set up through HQ like the other sites (`docs/preview.md`). Made-up data and one
  shared password until the lawyer and the penetration test. `docs/deploy.md` is for a
  server of its own and does not fit that one.
- Repo stays public (free CodeQL and CI). Monitoring goes to Sozially HQ: signed counts
  only, no error texts.
- TypeScript 7 / ESLint 10 postponed until the lint plugins support them.

## Done (recent)

- 2026-12-27, first remarks from the preview: an open employee page looks for news every
  minute, the pincode screen says 4 to 6 digits, the refresh button's box and the number
  badges fit, public pages show "Naar Cloxa" to someone with a login (no name, no
  status).
- 2026-12-27: `preview.cloxa.app` is live behind its password (first deploy 16fabce, put
  live from HQ), with the Supabase settings and mails of `docs/preview.md` and the demo
  bakery in it (784 registrations).
- 2026-12-26: Next.js 16.5.3 (security fixes of 15 December), `pnpm demo` and
  `db:migrate`; the server's part is in Sozially HQ (98 and 99, merged).
- 2026-12-24, page by page (P59): every page at eight window sizes, every dropdown and
  panel, every link and the way back, checked by an automatic walk in a real Chrome plus
  reviews, and fixed. The main ones: filters, week and scroll position survive "Terug";
  the browser's back button works inside the correction wizard; decisions happen in the
  card; loading screens have the shape of their page; one week switcher; "Bekijken" on
  rows that open; exports, Vandaag and Week read planned hours in full for larger teams
  (they were cut at 1000 rows since 2026-12-15, before anything was live).
- 2026-12-22, wide pages (P60): every page uses the whole width of a large screen
  (`docs/design.md` "Layout"): settings, modules and locations as cards, the weekly
  schedule as one card, and what helps with a task beside it.
- 2026-12-22, security review of both rounds: two low findings, both fixed (the offline
  worker only asks for files and without the login; an open panel no longer keeps names
  on screen past the 30 minutes without use).
- 2026-12-16 UX pass (`docs/plans/ux-pass.md`), 2026-12-11 pilot build
  (`docs/plans/pilot-build.md`).
- Inspection export v2 with the correction history (ADR 011).
- Legal state re-checked 2026-12-03 (`docs/legal-notes.md`): the general obligation is
  still a draft without a new date.

## Next steps (before go-live)

0. Preview: owner's first login by mail code, `sudo hq-install cloxa-setup --check`,
   then add the site to HQ's monitoring (`/healthz`).
1. Owner tests round 3 (private page https://claude.ai/artifact/QRvoREb2om1iDkmo4meT2G,
   43 tests, a short round of 23); Claude reads the answers there and fixes what comes
   out.
2. Owner: merge and deploy SoziallyOrg/sozially-hq#66, the HQ and Cloxa event secrets,
   one external pinger.
3. Owner: `main` requires a check named `verification` that no workflow provides; change
   that setting before PR 15 can be merged.
4. Lawyer review of privacy, voorwaarden, verwerkersovereenkomst; company details.
5. Infra per `docs/deploy.md` (owner): VPS, DNS, Supabase Pro, SMTP, secrets, deploy.
6. External pentest before real customer data.
7. Pilot with 1–2 real companies, incl. a senior user test. Phone work after that.

## Open questions (owner)

- Kiosk (owner's idea of 2026-12-27, from another employer): after the code, the
  person's own day and what is missing in it; a list of who is working on the start
  screen; the birthday as code. Advice: do the first, make the list a choice of the
  company without times, no birthday (colleagues know it). Changes ADR 005.
- An invited person who never opened the invite link cannot log in with a code (the
  login stays unconfirmed); the mail says to ask for a new invitation. Real fix after
  the pilot?

## Known limits

- The server's Supabase client ignores the no-cache headers on cookie writes (needs a
  review before changing).
- The shared local DB keeps every e2e kiosk (about 90); clean up now and then.
- Repeated 02:xx times on the autumn DST day in the correction form; offset paging can
  skip a row while events arrive; the activity log's person filter stops at 500 people.
- Firefox and Safari are only checked by reading the code, not by a test.
- Later: Expo apps, itsme/eID login, billing, `work_location` corrections, an adjust
  across midnight.
