/**
 * Fills the closed preview with a made-up bakery: two locations, eight people, six
 * weeks of hours, schedules and a question. See docs/preview.md.
 *
 *   pnpm demo --owner <e-mail> [--employee <e-mail>] [--env-file <path>] --confirm
 *
 * Only the two addresses given get a login; the rest of the team is staff without one.
 * No mail is sent. Safe to run again: it adds the days since the last time and changes
 * nothing that is there.
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY and SUPABASE_DB_URL (the
 * database itself, because the past cannot be clocked through the app). It refuses a
 * database that holds any other organization or is not marked as a preview
 * (docs/preview.md). Keys and addresses are never printed.
 *
 * Runs on Node's built-in TypeScript support: erasable syntax only.
 */
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import type { TransactionSql } from "postgres";

import type { Database } from "@cloxa/db";

import {
  brusselsTime,
  dayKey,
  DEMO_DAYS,
  DEMO_EMPLOYEE,
  DEMO_ORG,
  DEMO_SITES,
  DEMO_TEAM,
  DEMO_USAGE,
  demoRefusal,
  missingEvents,
  parseDemoArgs,
  shiftDay,
  type DemoEvent,
  type DemoEventType,
  type DemoPerson,
} from "./demo-lib.ts";
import {
  hostConfirmationMatches,
  needsHostConfirmation,
  targetHost,
} from "./ops-lib.ts";

function die(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

function setting(name: string): string {
  return process.env[name] ?? die(`${name} ontbreekt in het omgevingsbestand.`);
}

const parsed = parseDemoArgs(process.argv.slice(2));
if (!parsed.ok) die(`${parsed.message}\n\n${DEMO_USAGE}`, 2);
const options = parsed.options;
const envFile =
  options.envFile ?? fileURLToPath(new URL("../.env.local", import.meta.url));
if (options.envFile !== null || existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch {
    die(`Omgevingsbestand niet gevonden of onleesbaar: ${envFile}`);
  }
}

const url = setting("NEXT_PUBLIC_SUPABASE_URL");
const admin = createClient<Database>(url, setting("SUPABASE_SECRET_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const databaseUrl = new URL(setting("SUPABASE_DB_URL"));
const remote = needsHostConfirmation(url);
const sql = postgres(databaseUrl.href, {
  max: 1,
  onnotice: () => undefined,
  ...(remote ? { ssl: "require" as const } : {}),
});

async function ensureUser(email: string): Promise<string> {
  const [known] = await sql<{ id: string }[]>`
    select id from auth.users where lower(email) = ${email} limit 1`;
  if (known) return known.id;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw new Error(`Login aanmaken mislukt: ${error.code ?? error.status}`);
  return data.user.id;
}

interface Place {
  orgId: string;
  siteIds: readonly string[];
  ownerId: string;
}

async function ensureOrganization(ownerId: string): Promise<Place> {
  const [existing] = await sql<{ id: string }[]>`
    select organization.id from public.organizations as organization
    join public.memberships as membership on membership.organization_id = organization.id
    where organization.name = ${DEMO_ORG} and membership.user_id = ${ownerId}
      and membership.role = 'owner'`;
  let orgId = existing?.id;
  if (!orgId) {
    const { data, error } = await admin.rpc("rpc_admin_create_organization", {
      p_name: DEMO_ORG,
      p_owner_user_id: ownerId,
      p_owner_display_name: "Noor Eigenaar",
    });
    if (error || !data[0]) throw new Error(`Bedrijf aanmaken mislukt: ${error?.code}`);
    orgId = data[0].organization_id;
    await sql`
      update public.sites set name = ${DEMO_SITES[0]} where id = ${data[0].site_id}`;
  }
  const siteIds: string[] = [];
  for (const name of DEMO_SITES) {
    const [site] = await sql<{ id: string }[]>`
      select id from public.sites where organization_id = ${orgId} and name = ${name}`;
    const [created] = site
      ? [site]
      : await sql<{ id: string }[]>`
          insert into public.sites (organization_id, name)
          values (${orgId}, ${name}) returning id`;
    siteIds.push(created!.id);
  }
  return { orgId, siteIds, ownerId };
}

/** The person's record, found again by their code. */
async function ensurePerson(
  place: Place,
  person: DemoPerson,
  userId: string | null,
): Promise<string> {
  const [known] = await sql<{ id: string }[]>`
    select id from public.employees
    where organization_id = ${place.orgId} and employee_code = ${person.code}`;
  if (known) return known.id;
  if (userId) {
    await sql`
      insert into public.memberships (organization_id, user_id, role, status)
      values (${place.orgId}, ${userId}, 'employee', 'active')
      on conflict (organization_id, user_id) do nothing`;
  }
  const [created] = await sql<{ id: string }[]>`
    insert into public.employees
      (organization_id, user_id, display_name, employee_code, statute)
    values (${place.orgId}, ${userId}, ${person.name}, ${person.code}, ${person.statute})
    returning id`;
  await sql`
    insert into public.site_assignments (organization_id, site_id, employee_id)
    values (${place.orgId}, ${place.siteIds[person.site]!}, ${created!.id})`;
  await sql`
    insert into public.schedules
      (organization_id, employee_id, version, valid_from, pattern, created_by, notified_at)
    values (${place.orgId}, ${created!.id}, 1, ${shiftDay(dayKey(new Date()), -DEMO_DAYS)},
      ${sql.json(person.pattern)}, ${place.ownerId}, now())`;
  return created!.id;
}

/** Their newest registration that still counts (not replaced, not removed). */
async function lastEvent(employeeId: string): Promise<DemoEvent | null> {
  const [last] = await sql<{ type: DemoEventType; occurred_at: Date }[]>`
    select event.type, event.occurred_at from public.clock_events as event
    where event.employee_id = ${employeeId} and event.type <> 'void'
      and not exists (
        select 1 from public.clock_events as later
        where later.supersedes_event_id = event.id)
    order by event.occurred_at desc, event.server_at desc limit 1`;
  return last ? { type: last.type, at: last.occurred_at } : null;
}

/**
 * One registration in the past. A live one always gets the server's time, so this does
 * by hand what the append trigger does (lock, hash, chain head) except for that. The
 * chain stays valid. Needs `session_replication_role = replica` in `tx`.
 */
async function append(
  tx: TransactionSql,
  input: { orgId: string; siteId: string; employeeId: string; actorId: string },
  event: DemoEvent,
): Promise<void> {
  const [head] = await tx<{ prev: Buffer }[]>`
    select private.chain_lock_head(${input.orgId}::uuid, 'clock_events') as prev`;
  const [row] = await tx<{ id: string }[]>`
    insert into public.clock_events (
      organization_id, site_id, employee_id, type, occurred_at, source,
      actor_user_id, idempotency_key, server_at, prev_hash, hash)
    values (
      ${input.orgId}, ${input.siteId}, ${input.employeeId}, ${event.type}, ${event.at},
      'app', ${input.actorId}, gen_random_uuid(), ${event.at}, ${head!.prev},
      decode(md5(random()::text) || md5(random()::text), 'hex'))
    returning id`;
  const [hashed] = await tx<{ hash: Buffer }[]>`
    update public.clock_events as event
    set hash = private.chain_hash(event.prev_hash, private.clock_event_canonical(event))
    where event.id = ${row!.id}
    returning event.hash`;
  await tx`
    select private.chain_set_head(
      ${input.orgId}::uuid, 'clock_events', ${row!.id}::uuid, ${hashed!.hash})`;
}

/** One open question, so there is something to decide. */
async function ensureQuestion(place: Place, employeeId: string, userId: string) {
  const [any] = await sql`
    select 1 from public.correction_requests where employee_id = ${employeeId} limit 1`;
  if (any) return;
  const last = await lastEvent(employeeId);
  if (!last || last.type !== "clock_out") return;
  const proposed = {
    events: [
      {
        type: "break_start",
        occurred_at: brusselsTime(dayKey(last.at), 10 * 60).toISOString(),
        site_id: place.siteIds[DEMO_EMPLOYEE.site]!,
      },
      {
        type: "break_end",
        occurred_at: brusselsTime(dayKey(last.at), 10 * 60 + 15).toISOString(),
        site_id: place.siteIds[DEMO_EMPLOYEE.site]!,
      },
    ],
  };
  await sql`
    insert into public.correction_requests (
      organization_id, employee_id, requested_by, kind, proposed, reason)
    values (${place.orgId}, ${employeeId}, ${userId}, 'add', ${sql.json(proposed)},
      'Ik vergat mijn korte pauze te klokken.')`;
}

async function main(): Promise<void> {
  const names = await sql<{ name: string }[]>`select name from public.organizations`;
  const [database] = await sql<{ mark: string | null }[]>`
    select shobj_description(oid, 'pg_database') as mark
    from pg_database where datname = current_database()`;
  const refusal = demoRefusal({
    mark: database?.mark ?? null,
    apiHost: new URL(url).hostname,
    databaseHost: databaseUrl.hostname,
    databaseUser: decodeURIComponent(databaseUrl.username),
    organizations: names.map(({ name }) => name),
  });
  if (refusal) die(refusal);

  const team: readonly DemoPerson[] = options.employee
    ? [DEMO_EMPLOYEE, ...DEMO_TEAM]
    : DEMO_TEAM;
  console.log(`Doel: ${targetHost(url)}`);
  console.log(`  "${DEMO_ORG}" met ${team.length} verzonnen medewerkers`);
  console.log(
    `  uren tot nu, hoogstens ${DEMO_DAYS} dagen terug; er gaat geen mail weg`,
  );
  if (!options.confirm) die("\nNiets gewijzigd. Voeg --confirm toe om dit te doen.");
  if (remote) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const typed = await prompt.question(`Typ de host over (${targetHost(url)}): `);
    prompt.close();
    if (!hostConfirmationMatches(typed, url)) die("Host komt niet overeen. Gestopt.");
  }

  const place = await ensureOrganization(await ensureUser(options.owner));
  let added = 0;
  for (const person of team) {
    const own = person === DEMO_EMPLOYEE;
    const userId = own ? await ensureUser(options.employee!) : null;
    const employeeId = await ensurePerson(place, person, userId);
    const events = missingEvents(person, await lastEvent(employeeId), new Date(), own);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      for (const event of events) {
        await append(
          tx,
          {
            orgId: place.orgId,
            siteId: place.siteIds[person.site]!,
            employeeId,
            actorId: userId ?? place.ownerId,
          },
          event,
        );
      }
    });
    added += events.length;
    if (userId) await ensureQuestion(place, employeeId, userId);
  }
  console.log(`Klaar: ${added} registraties toegevoegd.`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Onbekende fout");
  process.exitCode = 1;
} finally {
  await sql.end();
}
