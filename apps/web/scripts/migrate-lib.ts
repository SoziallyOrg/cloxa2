/** Which migrations a database still needs, and what it says about its jobs. Pure. */
export interface MigrationFile {
  /** `20261211003300_db_hygiene.sql` */
  name: string;
  version: string;
  title: string;
}

const FILE = /^(\d{14})_([a-z0-9_]+)\.sql$/;

export function migrationPlan(
  files: readonly string[],
  applied: readonly string[],
): { ok: true; missing: MigrationFile[] } | { ok: false; message: string } {
  const all: MigrationFile[] = [];
  // Only .sql counts: the folder also holds a .gitkeep.
  for (const name of files.filter((file) => file.endsWith(".sql")).sort()) {
    const match = FILE.exec(name);
    if (!match) return { ok: false, message: `Not a migration file: ${name}` };
    all.push({ name, version: match[1]!, title: match[2]! });
  }
  const versions = new Set(all.map(({ version }) => version));
  if (versions.size !== all.length) {
    return { ok: false, message: "Two migrations have the same number." };
  }
  const done = new Set(applied);
  // An older release on a newer database is fine: migrations stay one release compatible.
  const newest = [...applied]
    .filter((version) => versions.has(version))
    .sort()
    .at(-1);
  const missing = all.filter(({ version }) => !done.has(version));
  const late = missing.find(({ version }) => newest !== undefined && version < newest);
  if (late) {
    return {
      ok: false,
      message: `${late.name} is older than what this database already has.`,
    };
  }
  return { ok: true, missing };
}

/**
 * What `private.check_jobs_scheduled()` complained about, in one line; null when the error
 * is something else. A migration that cannot schedule its nightly job only gives a notice,
 * so the job would silently never run.
 */
export function missingJobs(error: unknown): string | null {
  const message = error instanceof Error ? error.message : "";
  const names = /^jobs_missing: ([a-z, -]+)$/.exec(message)?.[1];
  return names === undefined
    ? null
    : `NOT SCHEDULED: ${names}. Turn on pg_cron and schedule them (docs/deploy.md section 6).`;
}
