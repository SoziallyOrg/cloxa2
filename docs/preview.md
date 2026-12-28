# The closed preview

A preview on `preview.cloxa.app` for a few invited people, with made-up data only. It is
not the pilot: the legal texts are concepts and there has been no penetration test. No
real company, no real staff.

- **Password.** The web server asks one shared password in front of every page and keeps
  search engines out. Open without it: `/healthz` for the monitor, and code and icons
  that are public in this repository anyway. The server's own files are kept in Sozially
  HQ.
- **New versions.** HQ builds a commit of the working branch on the server when a person
  presses Deploy. The build applies missing migrations itself
  (`pnpm --filter @cloxa/web db:migrate`), in the same list the Supabase CLI keeps.
- **Database.** A Supabase project of its own in Frankfurt. Before the pilot it is
  emptied or replaced, and every key is new.
- **Supabase settings.** As in `docs/deploy.md` section 3, with Site URL
  `https://preview.cloxa.app` and only `https://preview.cloxa.app/auth/confirm` and
  `cloxa://uitnodiging` as redirect URLs. The free plan has no limit on the length of a
  session.
- **Company.** `pnpm demo` makes "Bakkerij De Korenaar (demo)": two locations, eight
  people, six weeks of hours, schedules and one open question. Only the addresses given
  get a login.

## Filling it

Needs a file outside the repository with `NEXT_PUBLIC_SUPABASE_URL`,
`SUPABASE_SECRET_KEY` and `SUPABASE_DB_URL` (the session pooler address), filled in by
the owner.

    pnpm demo --owner <address> --employee <second address> --env-file <path> --confirm

Once per project the owner marks the database as a preview, in its SQL editor. Without
that mark the command refuses, so it can never fill the still empty database of
production:

    comment on database postgres is 'cloxa-preview';

It asks to type the project's address over, sends no mail, and refuses a database that
holds any other company. The other way round, `pnpm ops activate` refuses a database
that holds the demo company. Run it again to add the days since the last time; nothing
else changes.

The hours are written around the append-only rules, because the app cannot clock in the
past. The hash chain stays valid ("Controleer integriteit" confirms it). That is also
why it may never run next to real data.
