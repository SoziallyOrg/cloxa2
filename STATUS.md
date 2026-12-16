# Cloxa — status

Updated 2026-12-16.

## Goal & direction

- Belgian working-time registration for SMEs (later larger orgs). Factual registration
  only, simple enough for seniors. NL (nl-BE) only for now.
- Go live early 2027 with a pilot: request on cloxa.app, owner activates by hand
  (`pnpm ops`), no billing yet.
- Hosting: app on the owner's Hostinger VPS (Docker + Caddy, `docs/deploy.md`), DB on
  Supabase Frankfurt (Pro before real data), mail via Hostinger SMTP, everything on
  `cloxa.app`.

## Decisions (with the why)

- Greenfield rewrite (2026-09-27): Codex v1 was fixture-heavy and never deployable.
- Identity D (2026-10-02): owner's mix of forest/lime look, team day timeline, side
  panel, logo "c" as timer. Earlier iOS-like looks were rejected as copies.
  `docs/design.md`, `docs/design/identity-d.png`.
- Managers may correct hours directly (ADR 010): forgotten clock-outs and kiosk-only
  staff had no path. Reason required, origin marked, employee sees it, audited.
- Light mode only; dark mode dropped with identity D.
- Repo stays public (owner, 2026-12-03): keeps free CodeQL and unlimited CI minutes;
  accepted that code and docs (incl. known limits in ADRs) are readable.
- TypeScript 7 / ESLint 10 postponed: typescript-eslint and the React/import/a11y lint
  plugins don't support them yet (checked 2026-12-03).
- pnpm 12 adopted (2026-12-03), Dependabot grouped weekly.
- Monitoring via Sozially HQ (2026-12-03): signed server-error events, counts only, no
  error messages (free text can hold names). HQ alerts by Telegram/email.
- Pre-pilot gap review (2026-12-03, Gemini Neon + Codex + fable-architect): staff
  without login, employee edit, locations, invite resend, `ops reset-mfa` added (ADR
  012). Inviting never reveals whether an e-mail has a login; a login active elsewhere
  must accept an invitation itself; sign-out-everywhere only for active members; 60
  invites/hour per actor.

- 2026-12-15: owner wants agreed work done phase after phase without asking him to
  start; respect the RAM queue. CI trimmed (docs-only PRs skip, Dependabot monthly).
- Owner decisions 2026-12-10: employees get an in-app notice of a manager's change to
  their hours (who, reason) with a "Klopt niet" button that sends a question back, no
  e-mail; managers may correct hours from before the leave date for 30 days after
  someone leaves; the employee correction picker stays at 60 days. Owner cares most
  about privacy, security, performance and UI/UX; ask him non-technical questions.
- Also 2026-12-10: web first (phone-only work after the pilot); end of service = 30 days
  export access then anonymise; pilot terms concept values (3 months, 14 days notice,
  breach notice 48h, 30 days sub-processor notice, Belgian law); Supabase backups only;
  older devices supported later.
- 2026-12-11: closed organization = names removed after 30 days, everything deleted 1
  year after closing (lawyer to confirm). Continued the pilot build without ultracode.

## Done (recent)

- Full UI in identity D: role switch, clock bar, real desktop layout, kiosk, landing,
  404s.
- Dependencies current as of 2026-12-03 (Next 16.4.6, pnpm 12.25, postgres 4, Supabase
  CLI 3.5); all 30 Dependabot alerts fixed.
- Legal state re-checked 2026-12-03 (`docs/legal-notes.md`): general obligation still a
  draft, 1 Jan 2027 "no longer realistic", no new date.
- Server error reports to Sozially HQ (`apps/web/src/instrumentation.ts`); HQ side is PR
  SoziallyOrg/sozially-hq#66 (not merged).
- Inspection export v2 with the correction history (ADR 011): `cloxa.export.v2`,
  corrections file, signed manifest; v1 exports still verify. Needs review + the gated
  DB/e2e round.

## Next steps (before go-live)

1. Pilot build (plan: `docs/plans/pilot-build.md`): done 2026-12-11 on
   `pilot/integration`, merged into `rewrite/foundation`. All 46 packages (3 phone-only
   dropped) + final cross-package security review fixes. Green: 1266 unit, 2039 pgTAP,
   integration, 42 e2e, 14 screens. Left: owner walkthrough on the web, push.
2. UX pass (plan: `docs/plans/ux-pass.md`, from the Codex review of 2026-12-15 and the
   owner's notes): done 2026-12-16. P51 fixes, P52 calm shell + own navigation, P53
   popovers/edit panels, P54 list filters, P55 batched reads, P56 skeletons per page,
   P57 e2e/screens (42 e2e, 14 screens green), P58 polish after screenshot review.
   Not pushed since 265c7f3.
3. Owner: merge + deploy HQ PR #66, HQ and Cloxa event secrets; one external pinger.
4. Owner feedback on test round 2 (https://claude.ai/artifact/WcYEVDxX4dkViwnXfJDAxt).
5. Lawyer review of privacy, voorwaarden, verwerkersovereenkomst; company details.
6. Infra per `docs/deploy.md` (owner): VPS, DNS, Supabase Pro, SMTP, secrets, deploy.
7. External pentest before real customer data.
8. Pilot with 1–2 real companies, incl. a senior user test. Phone work after that.

## Open questions (owner)

- An invited person who never opened the invite link cannot log in with a code (the
  login stays unconfirmed); the invite mail now says to ask for a new invitation. Real
  fix after the pilot?
- Server Supabase client ignores no-cache headers on cookie writes: fix (needs review)?
- The shared local DB keeps every e2e kiosk (about 90 rows now); clean up old test
  kiosks now and then.
- Known edge cases left: repeated 02:xx times on the autumn DST day in the correction
  form; offset paging can skip a row while events arrive; a few lists still cap at 1000.
- Later: Expo apps, itsme/eID login, billing, `work_location` corrections, an adjust
  across midnight.
