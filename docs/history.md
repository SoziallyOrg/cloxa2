# Cloxa: earlier decisions and rounds

Moved out of `STATUS.md` to keep that short. Newest first.

- **2026-12-16, UX pass** (`docs/plans/ux-pass.md`, from the Codex review of 2026-12-15
  and the owner's notes): P51 fixes, P52 calm shell and own navigation, P53 popovers and
  edit panels, P54 list filters, P55 batched reads, P56 skeletons per page, P57 tests,
  P58 polish. 42 e2e and 14 screens green.
- **2026-12-15**: CI trimmed (docs-only PRs skip, Dependabot monthly).
- **2026-12-11, pilot build** (`docs/plans/pilot-build.md`): all 46 packages (3
  phone-only dropped) and the fixes of the security review across packages. 1266 unit,
  2039 pgTAP, integration, 42 e2e, 14 screens green.
- **2026-12-10**: pilot terms concept values (3 months, 14 days notice, breach notice
  48h, 30 days sub-processor notice, Belgian law); Supabase backups only; older devices
  supported later. The owner cares most about privacy, security, performance and UI/UX.
- **2026-12-03, gap review before the pilot** (Gemini Neon, Codex, fable-architect):
  staff without login, employee edit, locations, invite resend, `ops reset-mfa` (ADR
  012). Inviting never reveals whether an e-mail has a login; a login active elsewhere
  must accept an invitation itself; sign-out-everywhere only for active members; 60
  invites per hour per actor.
- **2026-12-03**: pnpm 12, Next 16.4.6, postgres 4, Supabase CLI 3.5; 30 Dependabot
  alerts fixed; server error reports to Sozially HQ (`apps/web/src/instrumentation.ts`).
- **2026-10-02, identity D**: the owner's mix of forest/lime look, team day timeline,
  side panel and the logo "c" as timer. Earlier iOS-like looks were rejected as copies.
- **2026-09-27, greenfield rewrite** (ADR 001): Codex v1 was fixture-heavy and never
  deployable; frozen at tag `codex-v1-final`.
