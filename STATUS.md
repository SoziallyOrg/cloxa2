# Cloxa — status

Updated 2026-12-03.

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

- Owner decisions 2026-12-10: employees get an in-app notice of a manager's change to
  their hours (who, reason) with a "Klopt niet" button that sends a question back, no
  e-mail; managers may correct hours from before the leave date for 30 days after
  someone leaves; the employee correction picker stays at 60 days. Owner cares most
  about privacy, security, performance and UI/UX; ask him non-technical questions.

## Done (recent)

- Full UI in identity D: role switch, clock bar, real desktop layout, kiosk, landing,
  404s.
- Dependencies current as of 2026-12-03 (Next 16.4.6, pnpm 12.25, postgres 4, Supabase
  CLI 3.5); all 30 Dependabot alerts fixed.
- Legal state re-checked 2026-12-03 (`docs/legal-notes.md`): general obligation still a
  draft, 1 Jan 2027 "no longer realistic", no new date.
- Server error reports to Sozially HQ (`apps/web/src/instrumentation.ts`); HQ side is PR
  SoziallyOrg/sozially-hq#66 (not merged).
- Manager corrections (DB + UI), reviewed twice by fable-architect, findings fixed.
- Overnight shifts in the correction wizard.
- Inspection export v2 with the correction history (ADR 011): `cloxa.export.v2`,
  corrections file, signed manifest; v1 exports still verify. Needs review + the gated
  DB/e2e round.
- Last full runs (2026-10-03): 777 unit, 1057 pgTAP, 31 e2e, 14 screens.

## Next steps (before go-live)

1. Land the 2026-12-03 batch: export v2 (main checkout, uncommitted), branch
   `integrate/review-fixes` (F:/cx-int: security, clock, wizard, kiosk fixes) and
   `feat/onboarding-gaps` (F:/cx-onb). Each needs its gated checks, then one full DB +
   e2e + screens round on the merged result, then push. Docker Desktop crashed on a
   stale `%LOCALAPPDATA%\docker-secrets-engine\engine.sock` (access denied): if it fails
   again the owner must delete that folder.
2. Owner: merge + deploy HQ PR #66, set the HQ and Cloxa event secrets (`docs/deploy.md`
   "Monitoring via Sozially HQ"); add one external uptime pinger.
3. Owner feedback on test round 2 (https://claude.ai/artifact/WcYEVDxX4dkViwnXfJDAxt),
   then fixes.
4. Lawyer review of privacy, voorwaarden, verwerkersovereenkomst; company details.
5. Infra per `docs/deploy.md` (owner): VPS, DNS, Supabase Pro, SMTP + SPF/DKIM/DMARC,
   secrets, first deploy, restore drill, header/SSL checks.
6. External pentest before real customer data.
7. Pilot with 1–2 real companies, incl. a senior user test.

## Open questions (owner)

- Server Supabase client ignores no-cache headers on cookie writes: fix (needs review)?
- Known edge cases left: repeated 02:xx times on the autumn DST day in the correction
  form; offset paging can skip a row while events arrive; a few lists still cap at 1000.
- Later: Expo apps, itsme/eID login, billing, `work_location` corrections, an adjust
  across midnight.
