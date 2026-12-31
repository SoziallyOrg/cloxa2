/**
 * Applies the migrations a database does not have yet, oldest first, each in its own
 * transaction. Forward only. For a server that builds a release itself (docs/preview.md);
 * the GitHub deploy uses `supabase db push`. Both keep the same list
 * (`supabase_migrations.schema_migrations`), so either can follow the other.
 *
 *   DATABASE_URL=… node scripts/migrate.ts            applies what is missing
 *   DATABASE_URL=… node scripts/migrate.ts --check    only says what is missing
 *
 * Both also say when a nightly job is not scheduled; with --check that is a failure.
 *
 * The address is read from the environment only and never printed.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import postgres from "postgres";

import { migrationPlan, missingJobs, type MigrationFile } from "./migrate-lib.ts";

const FOLDER = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
/** Any fixed number: two runs at the same time wait for each other. */
const LOCK = 7_204_118;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const address = process.env["DATABASE_URL"];
if (!address) fail("DATABASE_URL is missing.");
let host: string;
try {
  host = new URL(address).hostname;
} catch {
  fail("DATABASE_URL is not a valid address.");
}
const local = ["127.0.0.1", "localhost", "[::1]"].includes(host);
const sql = postgres(address, {
  max: 1,
  // Not dropped: a migration that cannot schedule its nightly job only says so here.
  onnotice: ({ severity, message }) => console.log(`  ${severity}: ${message}`),
  ...(local ? {} : { ssl: "require" as const }),
});

/** Something to tell in plain words; anything else that goes wrong is only named by its code. */
class Stop extends Error {}

async function main(): Promise<void> {
  const [ledger] = await sql<{ there: boolean }[]>`
    select to_regclass('supabase_migrations.schema_migrations') is not null as there`;
  const applied = ledger?.there
    ? await sql<{ version: string }[]>`
        select version from supabase_migrations.schema_migrations`
    : [];
  const plan = migrationPlan(
    readdirSync(FOLDER),
    applied.map(({ version }) => version),
  );
  if (!plan.ok) throw new Stop(plan.message);
  console.log(`${applied.length} applied, ${plan.missing.length} to do`);
  const check = process.argv.includes("--check");
  if (plan.missing.length === 0) return verifyJobs(check);
  // Not verified yet: a migration on the list may still schedule a job.
  if (check) return;

  if (!ledger?.there) {
    await sql`create schema if not exists supabase_migrations`;
    await sql`
      create table supabase_migrations.schema_migrations (
        version text not null primary key, statements text[], name text)`;
  }
  for (const file of plan.missing) await apply(file);
  await verifyJobs(false);
}

/** Says which nightly jobs are not scheduled. Only `strict` makes that a failure. */
async function verifyJobs(strict: boolean): Promise<void> {
  try {
    const [row] = await sql<{ result: string }[]>`
      select private.check_jobs_scheduled() as result`;
    console.log(row?.result ?? "The database gave no answer about its jobs.");
  } catch (error) {
    const missing = missingJobs(error);
    if (missing === null) throw error;
    if (strict) throw new Stop(missing);
    console.error(missing);
  }
}

async function apply(file: MigrationFile): Promise<void> {
  const content = readFileSync(`${FOLDER}${file.name}`, "utf8");
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe(content);
      await tx`
        insert into supabase_migrations.schema_migrations (version, statements, name)
        values (${file.version}, ${[content]}, ${file.title})`;
    });
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    throw new Stop(
      `${file.name} failed (${code ?? "no code"}): ${message ?? "unknown"}`,
    );
  }
  console.log(`  ${file.name}`);
}

try {
  await sql`select pg_advisory_lock(${LOCK})`;
  try {
    await main();
  } finally {
    // Not left to the end of the connection: a pooler can keep the real one open.
    await sql`select pg_advisory_unlock(${LOCK})`;
  }
} catch (error) {
  // Never the whole error: it can hold the address.
  console.error(
    error instanceof Stop
      ? error.message
      : `The database did not answer (${(error as { code?: string }).code ?? "error"}).`,
  );
  process.exitCode = 1;
} finally {
  await sql.end();
}
