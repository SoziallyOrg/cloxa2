/**
 * Operator CLI: pilot requests and onboarding. There is deliberately no web
 * super-admin; this runs on the operator's machine with the service key.
 *
 *   pnpm ops requests
 *   pnpm ops activate <request-id> [--name "Naam"] [--site "Naam"] --confirm
 *   pnpm ops reject <request-id> --confirm
 *   pnpm ops forget-request <request-id> --confirm
 *   pnpm ops reset-mfa <email> --confirm
 *
 * Target: the Supabase URL and secret key from the environment
 * (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY): from `--env-file <path>`
 * when given, else from apps/web/.env.local (the local stack). Variables set in
 * the shell win over both files. See docs/deploy.md ("Een klant activeren").
 *
 * Changing commands print what they will do and refuse without `--confirm`.
 * Against anything but loopback the operator must also type the host back. The
 * key is never printed.
 *
 * Runs on Node's built-in TypeScript support: erasable syntax only, and
 * type-only imports from workspace packages.
 */
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@cloxa/db";

import {
  confirmRefusal,
  hostConfirmationMatches,
  needsHostConfirmation,
  parseOpsArgs,
  targetHost,
  USAGE,
  type OpsCommand,
} from "./ops-lib.ts";

type Client = SupabaseClient<Database>;

interface PilotRequest {
  id: string;
  created_at: string;
  status: string;
  company_name: string;
  vat_number: string;
  contact_name: string;
  email: string;
  phone: string | null;
  employee_range: string;
  sector: string;
  message: string | null;
}

function die(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

/** Only the error code and message of a failed call: never a key or a payload. */
function describeError(
  step: string,
  error: { message: string; code?: string | undefined } | null,
) {
  return `${step} mislukt: ${error?.code ?? ""} ${error?.message ?? "geen antwoord"}`.trim();
}

function connect(): { client: Client; url: string } {
  const url = process.env["NEXT_PUBLIC_SUPABASE_URL"] ?? process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SECRET_KEY"];
  if (!url || !key) {
    die(
      "NEXT_PUBLIC_SUPABASE_URL en SUPABASE_SECRET_KEY ontbreken. Draai `pnpm --filter @cloxa/web setup:env` (lokaal) of geef --env-file mee.",
    );
  }
  if (targetHost(url) === null) die("NEXT_PUBLIC_SUPABASE_URL is geen geldige URL.");
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { client, url };
}

async function fetchRequests(
  client: Client,
  id: string | null,
): Promise<PilotRequest[]> {
  const { data, error } = await client.rpc(
    "rpc_admin_list_pilot_requests",
    id === null ? {} : { p_id: id },
  );
  if (error) die(describeError("Aanvragen ophalen", error));
  return data as PilotRequest[];
}

function printRequest(request: PilotRequest): void {
  console.log(`  id:         ${request.id}`);
  console.log(`  status:     ${request.status}`);
  console.log(`  ontvangen:  ${request.created_at}`);
  console.log(`  bedrijf:    ${request.company_name} (${request.vat_number})`);
  console.log(`  contact:    ${request.contact_name} <${request.email}>`);
  console.log(`  telefoon:   ${request.phone ?? "-"}`);
  console.log(
    `  grootte:    ${request.employee_range} medewerkers, sector ${request.sector}`,
  );
  if (request.message)
    console.log(`  bericht:    ${request.message.replace(/\s+/g, " ")}`);
}

async function listRequests(client: Client): Promise<void> {
  const requests = await fetchRequests(client, null);
  if (requests.length === 0) {
    console.log("Geen open aanvragen.");
    return;
  }
  console.log(
    `${requests.length} open aanvra${requests.length === 1 ? "ag" : "gen"}:\n`,
  );
  for (const request of requests) {
    printRequest(request);
    console.log("");
  }
}

async function confirmHost(url: string): Promise<void> {
  if (!needsHostConfirmation(url)) return;
  const host = targetHost(url) as string;
  console.log(`\nDit is NIET je lokale stack: ${host}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const typed = await rl.question(`Typ de host om door te gaan (${host}): `);
    if (!hostConfirmationMatches(typed, url)) die("Host komt niet overeen. Gestopt.");
  } finally {
    rl.close();
  }
}

/** The auth user for the contact: a fresh invite (Dutch email), or the existing account. */
async function inviteContact(client: Client, email: string): Promise<string> {
  const { data, error } = await client.auth.admin.inviteUserByEmail(email);
  if (!error && data.user) {
    console.log("Uitnodiging per e-mail verstuurd.");
    return data.user.id;
  }
  if (error && error.code !== "email_exists") {
    die(
      describeError("Uitnodigen", { message: error.message, code: error.code ?? "" }),
    );
  }

  // Already has a login (an earlier attempt, or a colleague elsewhere): reuse it.
  for (let page = 1; page <= 50; page += 1) {
    const { data: list, error: listError } = await client.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (listError) die(describeError("Gebruikers opzoeken", listError));
    const found = list.users.find((user) => user.email?.toLowerCase() === email);
    if (found) {
      console.log(
        "Dit e-mailadres heeft al een login: geen nieuwe uitnodiging verstuurd (inloggen kan met een e-mailcode).",
      );
      return found.id;
    }
    if (list.users.length < 200) break;
  }
  return die("Het e-mailadres bestaat al, maar de gebruiker werd niet gevonden.");
}

async function activate(
  client: Client,
  request: PilotRequest,
  site: string | null,
  name: string | null,
): Promise<void> {
  const userId = await inviteContact(client, request.email);
  const { data, error } = await client.rpc("rpc_admin_activate_pilot_request", {
    p_request_id: request.id,
    p_owner_user_id: userId,
    ...(site === null ? {} : { p_site_name: site }),
    ...(name === null ? {} : { p_org_name: name }),
  });
  if (error || !data[0]) {
    die(describeError("Organisatie aanmaken", error));
  }
  const created = data[0];
  console.log("Klaar. Organisatie aangemaakt en aanvraag als geactiveerd gemarkeerd.");
  console.log(`  organisatie: ${created.organization_id}`);
  console.log(`  locatie:     ${created.site_id}`);
  console.log(
    "De eigenaar krijgt de uitnodiging en stelt bij de eerste keer zijn beveiligingsapp in.",
  );
}

async function reject(client: Client, request: PilotRequest): Promise<void> {
  const { data, error } = await client.rpc("rpc_admin_reject_pilot_request", {
    p_request_id: request.id,
  });
  if (error) die(describeError("Afwijzen", error));
  console.log(
    data ? "Aanvraag afgewezen." : "Niets gewijzigd: de aanvraag is niet meer open.",
  );
}

/**
 * Erasure on request: deletes the pilot request record, whatever its status. Prints
 * only the company name and status, never the contact details. An organization the
 * request created stays. Backups keep the row until Supabase rotates them out.
 */
async function forgetRequest(
  client: Client,
  url: string,
  command: Extract<OpsCommand, { kind: "forget-request" }>,
): Promise<void> {
  const [request] = await fetchRequests(client, command.id);
  if (!request) die("Geen aanvraag met dit id.");

  console.log("Aanvraag:");
  console.log(`  id:         ${request.id}`);
  console.log(`  bedrijf:    ${request.company_name}`);
  console.log(`  status:     ${request.status}`);
  console.log("\nDit gaat er gebeuren:");
  console.log(
    "  de aanvraag met alle contactgegevens definitief wissen (niet terug te draaien)",
  );
  if (request.status === "activated") {
    console.log("  de organisatie die ervan gemaakt is, blijft bestaan");
  }

  const refusal = confirmRefusal(command);
  if (refusal) die(`\n${refusal}`);
  await confirmHost(url);

  console.log("");
  const { data, error } = await client.rpc("rpc_admin_forget_pilot_request", {
    p_request_id: request.id,
  });
  if (error) die(describeError("Wissen", error));
  console.log(
    data
      ? "Aanvraag gewist. Kopieën in Supabase-back-ups verdwijnen met de bewaartermijn van de back-ups."
      : "Niets gewist: de aanvraag bestond niet meer.",
  );
}

/** "2 owner, 1 employee": the memberships of a login by role, never names. */
function describeRoles(roles: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const role of roles) counts.set(role, (counts.get(role) ?? 0) + 1);
  return [...counts].map(([role, count]) => `${count} ${role}`).join(", ");
}

/**
 * A lost phone with the only authenticator: remove every second factor of the
 * login and end all its sessions, so the person signs in with an e-mail code and
 * sets up a new app. One database function does it all in one transaction (factors,
 * sessions, one audit row per organization), so a failure leaves nothing half done.
 */
async function resetMfa(
  client: Client,
  url: string,
  command: Extract<OpsCommand, { kind: "reset-mfa" }>,
): Promise<void> {
  const { data: found, error: lookupError } = await client.rpc(
    "rpc_admin_mfa_reset_info",
    { p_email: command.email },
  );
  if (lookupError) die(describeError("Gebruiker opzoeken", lookupError));
  const info = found[0];
  if (!info) die("Geen gebruiker met dit e-mailadres.");

  const memberships = info.roles.length;
  console.log("Gebruiker gevonden.");
  console.log(
    `  lid van ${memberships} organisatie${memberships === 1 ? "" : "s"}${memberships > 0 ? ` (${describeRoles(info.roles)})` : ""}`,
  );
  console.log("\nDit gaat er gebeuren:");
  console.log(
    `  1. ${info.factor_count} beveiligingsapp${info.factor_count === 1 ? "" : "s"} wissen${info.factor_count === 0 ? " (er zijn er geen)" : ""}`,
  );
  console.log("  2. alle sessies van deze gebruiker beëindigen, in elke organisatie");
  console.log(
    memberships > 0
      ? `  3. in elke organisatie (${memberships}) een regel in het activiteitenlog zetten`
      : "  3. LET OP: deze login is nergens lid, dus er komt geen regel in het activiteitenlog",
  );
  console.log(
    "\nTip: toegangstokens die al uitgegeven zijn, werken nog tot 1 uur na het afmelden.",
  );

  const refusal = confirmRefusal(command);
  if (refusal) die(`\n${refusal}`);
  await confirmHost(url);

  console.log("");
  const { data: done, error: resetError } = await client.rpc("rpc_admin_reset_mfa", {
    p_user_id: info.user_id,
  });
  if (resetError) die(describeError("Beveiligingsapp wissen", resetError));
  const result = done[0];
  if (!result) die("Geen antwoord van de database. Controleer of het gelukt is.");

  console.log(
    `${result.factors_removed} beveiligingsapp${result.factors_removed === 1 ? "" : "s"} gewist, ${result.sessions_revoked} sessie${result.sessions_revoked === 1 ? "" : "s"} beëindigd.`,
  );
  console.log(
    result.audited_orgs > 0
      ? `Activiteitenlog: ${result.audited_orgs} regel${result.audited_orgs === 1 ? "" : "s"}.`
      : "Geen regel in het activiteitenlog (de login is nergens lid).",
  );
  console.log(
    "Klaar. De gebruiker logt in met een e-mailcode en stelt daarna een nieuwe beveiligingsapp in.",
  );
}

async function run(command: OpsCommand): Promise<void> {
  const { client, url } = connect();
  console.log(`Doel: ${targetHost(url)}\n`);

  if (command.kind === "requests") {
    await listRequests(client);
    return;
  }

  if (command.kind === "reset-mfa") {
    await resetMfa(client, url, command);
    return;
  }

  if (command.kind === "forget-request") {
    await forgetRequest(client, url, command);
    return;
  }

  const [request] = await fetchRequests(client, command.id);
  if (!request) die("Geen aanvraag met dit id.");
  if (request.status !== "open")
    die(`Deze aanvraag is al ${request.status}. Niets te doen.`);

  console.log("Aanvraag:");
  printRequest(request);
  console.log("\nDit gaat er gebeuren:");
  if (command.kind === "activate") {
    console.log(`  1. ${request.email} uitnodigen (of hun bestaande login gebruiken)`);
    const organization = command.name ?? request.company_name;
    console.log(
      `  2. organisatie "${organization}" aanmaken met eerste locatie "${command.site ?? organization}", en de contactpersoon als eigenaar`,
    );
    console.log("  3. de aanvraag als geactiveerd markeren");
  } else {
    console.log("  de aanvraag als afgewezen markeren (er wordt niets verstuurd)");
  }

  const refusal = confirmRefusal(command);
  if (refusal) die(`\n${refusal}`);
  await confirmHost(url);

  console.log("");
  if (command.kind === "activate")
    await activate(client, request, command.site, command.name);
  else await reject(client, request);
}

async function main(): Promise<void> {
  const parsed = parseOpsArgs(process.argv.slice(2));
  if (!parsed.ok) die(`${parsed.message}\n\n${USAGE}`, 2);

  // Either the file named on the command line or the local one, never both:
  // .env.local must not quietly decide which stack a production run talks to.
  const envFile =
    parsed.command.envFile ?? fileURLToPath(new URL("../.env.local", import.meta.url));
  if (parsed.command.envFile !== null || existsSync(envFile)) {
    try {
      process.loadEnvFile(envFile);
    } catch {
      die(`Omgevingsbestand niet gevonden of onleesbaar: ${envFile}`);
    }
  }
  await run(parsed.command);
}

// Only when run as a script, so the pure parts stay importable.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
