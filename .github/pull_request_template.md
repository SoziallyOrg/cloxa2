## What and why

## Checks

- [ ] Tests prove the behaviour (targeted, not the whole suite)
- [ ] No new dependency, or the reason is given here:
- [ ] UI copy only via `packages/i18n`

## Migrations (skip if none)

- [ ] Expand/contract: the previous release still works on this schema
- [ ] New function parameters have a default; old signatures are dropped one release
      later, after the offline queue max age
- [ ] A recent Supabase backup exists before this is merged (docs/deploy.md section 6)
- [ ] New table: RLS and a pgTAP cross-tenant denial test
