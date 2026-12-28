/**
 * Operator CLI: pilot requests and onboarding. There is deliberately no web
 * super-admin; this runs on the operator's machine with the service key.
 *
 *   pnpm ops requests
 *   pnpm ops activate <request-id> [--name "Naam"] [--site "Naam"] --confirm
 *   pnpm ops resend-owner <organization-id> --confirm
 *   pnpm ops reject <request-id> --confirm
 *   pnpm ops forget-request <request-id> --confirm
 *   pnpm ops reset-mfa <email> --confirm
 *   pnpm ops close-org <organization-id> --name "Exact name" [--by "Name"] --confirm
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

import { DEMO_ORG } from "./demo-lib.ts";
import { INVITATION_MAIL_OPTIONS } from "../src/lib/auth/invitation-mail.ts";
import { authErrorCode } from "../src/lib/auth/supabase-errors.ts";
import {
  closeOrgNameRefusal,
  confirmRefusal,
  hostConfirmationMatches,
  needsHostConfirmation,
  ownerMailReport,
  parseOpsArgs,
  resendOwnerRefusal,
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
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      // The mailed button must work on the owner's own device.
      flowType: "implicit",
    },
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

interface ContactLogin {
  id: string;
  /** Made by this run: goes again when the organization cannot be created. */
  created: boolean;
  confirmed: boolean;
}

/**
 * The login of the contact: a new one, or the existing account. No mail yet. A new
 * login is confirmed (without a password), so the person can ask for a code on the
 * login page whenever they want: a code from that mailbox is the only way in.
 */
async function contactLogin(client: Client, email: string): Promise<ContactLogin> {
  const { data, error } = await client.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (!error && data.user) return { id: data.user.id, created: true, confirmed: true };
  if (error && error.code !== "email_exists") {
    die(
      describeError("Login aanmaken", {
        message: error.message,
        code: error.code ?? "",
      }),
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
      console.log("Dit e-mailadres heeft al een login: die wordt gebruikt.");
      return {
        id: found.id,
        created: false,
        confirmed: Boolean(found.email_confirmed_at),
      };
    }
    if (list.users.length < 200) break;
  }
  return die("Het e-mailadres bestaat al, maar de gebruiker werd niet gevonden.");
}

/**
 * Why no real company may start in this database, or null. The demo writes made-up hours
 * around the append-only rules (scripts/demo.ts), so it never shares one with a customer.
 */
export async function demoCompanyRefusal(client: Client): Promise<string | null> {
  const { data, error } = await client
    .from("organizations")
    .select("id")
    .eq("name", DEMO_ORG)
    .limit(1);
  if (error) return describeError("Controleren op het demobedrijf", error);
  return data.length === 0
    ? null
    : `Hier staat het demobedrijf "${DEMO_ORG}": dit is een preview. Activeer een echte klant alleen in een eigen, lege database.`;
}

/**
 * Mails the owner the invitation. Returns the error code, or null when it went out. A
 * login that was invited by an earlier release and never came in is confirmed first:
 * Supabase sends no code to an unconfirmed one.
 */
async function mailOwner(
  client: Client,
  login: { id: string; confirmed: boolean },
  email: string,
): Promise<string | null> {
  if (!login.confirmed) {
    const { error } = await client.auth.admin.updateUserById(login.id, {
      email_confirm: true,
    });
    if (error) return authErrorCode(error);
  }
  const { error } = await client.auth.signInWithOtp({
    email,
    options: INVITATION_MAIL_OPTIONS,
  });
  return error ? authErrorCode(error) : null;
}

function printMailReport(mailError: string | null, organizationId: string): void {
  const report = ownerMailReport(mailError, organizationId);
  if (mailError === null) {
    console.log(report);
    return;
  }
  console.error(report);
  process.exitCode = 1;
}

async function activate(
  client: Client,
  request: PilotRequest,
  site: string | null,
  name: string | null,
): Promise<void> {
  const refusal = await demoCompanyRefusal(client);
  if (refusal) die(refusal);
  const login = await contactLogin(client, request.email);
  const { data, error } = await client.rpc("rpc_admin_activate_pilot_request", {
    p_request_id: request.id,
    p_owner_user_id: login.id,
    ...(site === null ? {} : { p_site_name: site }),
    ...(name === null ? {} : { p_org_name: name }),
  });
  const created = data?.[0];
  if (error || !created) {
    // Nobody was mailed. Refused by the database when the login did become an owner.
    if (login.created) await client.auth.admin.deleteUser(login.id);
    return die(describeError("Organisatie aanmaken", error));
  }
  console.log("Klaar. Organisatie aangemaakt en aanvraag als geactiveerd gemarkeerd.");
  console.log(`  organisatie: ${created.organization_id}`);
  console.log(`  locatie:     ${created.site_id}`);
  printMailReport(
    await mailOwner(client, login, request.email),
    created.organization_id,
  );
}

/**
 * A fresh invitation for an owner who never logged in: `activate` works only once.
 * Goes to the address the login has, never to another one, and changes nothing else.
 */
async function resendOwner(
  client: Client,
  url: string,
  command: Extract<OpsCommand, { kind: "resend-owner" }>,
): Promise<void> {
  const { data, error } = await client.rpc("rpc_admin_owner_login_info", {
    p_org: command.id,
  });
  if (error) die(describeError("Eigenaar opzoeken", error));
  const owner = data[0];
  const notAllowed = resendOwnerRefusal(owner);
  if (!owner || notAllowed) return die(notAllowed ?? "Geen eigenaar gevonden.");

  console.log("Organisatie:");
  console.log(`  id:         ${owner.organization_id}`);
  console.log(`  naam:       ${owner.name}`);
  console.log(`  eigenaar:   ${owner.email} (nog nooit ingelogd)`);
  console.log("\nDit gaat er gebeuren:");
  console.log("  de uitnodiging opnieuw naar dit e-mailadres mailen");

  const refusal = confirmRefusal(command);
  if (refusal) die(`\n${refusal}`);
  await confirmHost(url);

  console.log("");
  printMailReport(
    await mailOwner(
      client,
      { id: owner.user_id, confirmed: owner.email_confirmed },
      owner.email,
    ),
    owner.organization_id,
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

/**
 * End of a customer's service (ADR 018, docs/runbooks/close-organization.md). The
 * dry run shows what would be touched; with --confirm the exact organization name
 * must be typed back (--name) and, off-machine, the host. Nothing is deleted: the
 * owner and admins keep read + export for 30 days, then the anonymise job runs.
 */
async function closeOrg(
  client: Client,
  url: string,
  command: Extract<OpsCommand, { kind: "close-org" }>,
): Promise<void> {
  const { data: found, error: lookupError } = await client.rpc(
    "rpc_admin_close_organization_info",
    { p_org: command.id },
  );
  if (lookupError) die(describeError("Organisatie opzoeken", lookupError));
  const info = found[0];
  if (!info) die("Geen organisatie met dit id.");
  if (info.closed_at !== null) {
    die(
      `Deze organisatie is al gesloten op ${info.closed_at}. Niets te doen (zie: pnpm ops org-status ${info.organization_id}).`,
    );
  }

  console.log("Organisatie:");
  console.log(`  id:                        ${info.organization_id}`);
  console.log(`  naam:                      ${info.name}`);
  console.log(`  medewerkers (dossiers):    ${info.employees}`);
  console.log("\nDit gaat er gebeuren:");
  console.log(
    `  1. ${info.memberships_to_suspend} lid/leden schorsen (iedereen behalve eigenaars en beheerders)`,
  );
  console.log(
    `  2. ${info.logins_to_sign_out} login(s) afmelden die nergens anders actief zijn`,
  );
  console.log(
    `  3. ${info.devices_to_revoke} kiosk(en) intrekken en ${info.pairing_codes} koppelcode(s) wissen`,
  );
  console.log(`  4. ${info.invitations_open} openstaande uitnodiging(en) sluiten`);
  console.log(
    `  5. ${info.owners_admins_kept} eigenaar(s)/beheerder(s) blijven 30 dagen kunnen lezen en exporteren (geen wijzigingen meer)`,
  );
  console.log("  6. een regel in het activiteitenlog zetten");
  if (info.open_shifts > 0) {
    console.log(
      `\nLET OP: ${info.open_shifts} medewerker(s) hebben nog een open dienst. Na het sluiten kan die niet meer afgesloten worden. Laat de klant dat eerst corrigeren.`,
    );
  }
  console.log(
    "\nTip: vraag de klant eerst een export te maken en medewerkers te laten synchroniseren (offline registraties gaan anders verloren).",
  );

  const refusal =
    confirmRefusal(command) ?? closeOrgNameRefusal(command.name, info.name);
  if (refusal) die(`\n${refusal}`);
  await confirmHost(url);

  console.log("");
  const { data, error } = await client.rpc("rpc_admin_close_organization", {
    p_org: info.organization_id,
    p_expected_name: command.name ?? "",
    p_closed_by: command.by ?? "operator",
  });
  if (error) die(describeError("Organisatie sluiten", error));
  const result = data[0];
  if (!result) die("Geen antwoord van de database. Controleer of het gelukt is.");

  console.log("Klaar. De organisatie is gesloten.");
  console.log(`  gesloten op:      ${result.closed_at}`);
  console.log(`  lezen en export:  tot ${result.grace_ends_at} (daarna anonimiseren)`);
  console.log(
    `  geschorst: ${result.memberships_suspended}, kiosken ingetrokken: ${result.devices_revoked}, uitnodigingen gesloten: ${result.invitations_closed}, sessies beëindigd: ${result.sessions_revoked}`,
  );
  console.log(
    "Volgende stap: zet de datum van het anonimiseren in je agenda (runbook close-organization).",
  );
}

/**
 * Read-only: open, closed (30 days to read and export), names removed, or deleted a year
 * after closing (ADR 018). Dates come from the database; the nightly jobs do the work.
 */
async function orgStatus(
  client: Client,
  command: Extract<OpsCommand, { kind: "org-status" }>,
): Promise<void> {
  const { data, error } = await client.rpc("rpc_admin_organization_status", {
    p_org: command.id,
  });
  if (error) die(describeError("Organisatie opzoeken", error));
  const info = data[0];
  if (!info) die("Geen organisatie met dit id.");

  const labels: Record<string, string> = {
    open: "open",
    closed: "gesloten",
    anonymised: "namen verwijderd",
    purged: "alles gewist",
  };
  console.log(`  id:               ${info.organization_id}`);
  console.log(`  naam:             ${info.name ?? "(gewist)"}`);
  console.log(`  status:           ${labels[info.state] ?? info.state}`);
  if (info.closed_at !== null) console.log(`  gesloten op:      ${info.closed_at}`);
  if (info.state === "closed") {
    console.log(
      `  namen weg na:     ${info.grace_ends_at} (de nachtelijke taak doet het vanzelf)`,
    );
  }
  if (info.anonymised_at !== null) {
    console.log(`  namen weg op:     ${info.anonymised_at}`);
  }
  if (info.state === "closed" || info.state === "anonymised") {
    console.log(
      `  alles gewist na:  ${info.purge_at} (een jaar na het sluiten, ook vanzelf)`,
    );
  }
  if (info.purged_at !== null) console.log(`  gewist op:        ${info.purged_at}`);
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

  if (command.kind === "resend-owner") {
    await resendOwner(client, url, command);
    return;
  }

  if (command.kind === "close-org") {
    await closeOrg(client, url, command);
    return;
  }

  if (command.kind === "org-status") {
    await orgStatus(client, command);
    return;
  }

  const [request] = await fetchRequests(client, command.id);
  if (!request) die("Geen aanvraag met dit id.");
  if (request.status !== "open")
    die(
      `Deze aanvraag is al ${request.status}. Niets te doen.${request.status === "activated" ? " Kreeg de eigenaar geen e-mail? Gebruik resend-owner <organisatie-id>." : ""}`,
    );

  console.log("Aanvraag:");
  printRequest(request);
  console.log("\nDit gaat er gebeuren:");
  if (command.kind === "activate") {
    console.log(
      `  1. een login maken voor ${request.email} (of hun bestaande login gebruiken)`,
    );
    const organization = command.name ?? request.company_name;
    console.log(
      `  2. organisatie "${organization}" aanmaken met eerste locatie "${command.site ?? organization}", en de contactpersoon als eigenaar`,
    );
    console.log("  3. de aanvraag als geactiveerd markeren");
    console.log("  4. de uitnodiging mailen naar dit e-mailadres");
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
