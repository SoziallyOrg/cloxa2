# The closed preview

A preview on `preview.cloxa.app` for a few invited people, with made-up data only. It is
not the pilot: the legal texts are concepts and there has been no penetration test. No
real company, no real staff.

- **Password.** nginx asks one shared password in front of every page
  (`deploy/preview/site.conf`). Open without it: `/healthz` for the monitor, and code
  and icons that are public in this repository anyway. Search engines are told to stay
  away.
- **Database.** A Supabase project of its own in Frankfurt. Before the pilot it is
  emptied or replaced, and every key is new.
- **Company.** `pnpm demo` makes "Bakkerij De Korenaar (demo)": two locations, eight
  people, six weeks of hours, schedules and one open question. Only the addresses given
  get a login.

## Filling it

Needs a file outside the repository with `NEXT_PUBLIC_SUPABASE_URL`,
`SUPABASE_SECRET_KEY` and `SUPABASE_DB_URL` (the session pooler address), filled in by
the owner.

    pnpm demo --owner <address> --employee <second address> --env-file <path> --confirm

It asks to type the project's address over, sends no mail, and refuses a database that
holds any other company. Run it again to add the days since the last time; nothing else
changes.

The hours are written around the append-only rules, because the app cannot clock in the
past. The hash chain stays valid ("Controleer integriteit" confirms it). That is also
why it may never run next to real data.
