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
- TypeScript 7 / ESLint 10 postponed: Next's lint plugins don't support them yet.

## Done (recent)

- Full UI in identity D: role switch, clock bar, real desktop layout, kiosk, landing,
  404s. Dependencies current as of 2026-10-03 (Next 16.3.8, React 19.3, vitest 5).
- Manager corrections (DB + UI), reviewed twice by fable-architect, findings fixed.
- Overnight shifts in the correction wizard.
- Last full runs (2026-10-03): 777 unit, 1057 pgTAP, 31 e2e, 14 screens.

## Next steps (before go-live)

1. **Repo is archived on GitHub** (since 2026-11-08): pushes fail. Unarchive or move;
   local commit `style: prettier on correction days` is unpushed (fixes the red CI).
2. Owner feedback on test round 2 (https://claude.ai/artifact/WcYEVDxX4dkViwnXfJDAxt),
   then fixes.
3. Re-check the legal state of the 2027 obligation (`docs/legal-notes.md` §2, last
   checked 2026-09) and dependency updates since October.
4. Inspection export with correction history (legal-notes must-have; now only `edited`
   flags).
5. Monitoring and alerting (uptime + errors, EU, no PII).
6. Lawyer review of privacy, voorwaarden, verwerkersovereenkomst; company details.
7. Infra per `docs/deploy.md` (owner): VPS, DNS, Supabase Pro, SMTP + SPF/DKIM/DMARC,
   secrets, first deploy, restore drill, header/SSL checks.
8. External pentest before real customer data.
9. Pilot with 1–2 real companies, incl. a senior user test.

## Open questions (owner)

- Notify employees about manager corrections, with a way to object?
- Grace window to correct someone after they leave?
- Server Supabase client ignores no-cache headers on cookie writes: fix (needs review)?
- Uncommitted `packageManager: pnpm@12.8.1` + lockfile change (from a newer local pnpm):
  adopt pnpm 12 or revert?
- Later: Expo apps, itsme/eID login, billing, `work_location` corrections, an adjust
  across midnight.
