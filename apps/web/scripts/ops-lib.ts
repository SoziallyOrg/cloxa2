/**
 * The pure parts of the operator CLI (`pnpm ops`): argument parsing and the
 * confirmation guards. No I/O, so they can be tested. Runs on Node's built-in
 * TypeScript support: erasable syntax only.
 */

export type OpsCommand =
  | { kind: "requests"; envFile: string | null }
  | {
      kind: "activate";
      id: string;
      site: string | null;
      /** Corrected organization name; null keeps the company name of the request. */
      name: string | null;
      confirm: boolean;
      envFile: string | null;
    }
  | { kind: "reject"; id: string; confirm: boolean; envFile: string | null }
  | { kind: "forget-request"; id: string; confirm: boolean; envFile: string | null }
  | { kind: "reset-mfa"; email: string; confirm: boolean; envFile: string | null }
  | { kind: "org-status"; id: string; envFile: string | null }
  /** `id` is the organization: what `activate` printed. */
  | { kind: "resend-owner"; id: string; confirm: boolean; envFile: string | null }
  | {
      kind: "close-org";
      /** The organization id (not the name: names are not unique). */
      id: string;
      /** The exact organization name, typed back as the second safety. */
      name: string | null;
      /** Label stored as `closed_by`; null means "operator". */
      by: string | null;
      confirm: boolean;
      envFile: string | null;
    };

export type ParseResult =
  { ok: true; command: OpsCommand } | { ok: false; message: string };

export const USAGE = [
  "Gebruik: pnpm ops <commando>",
  "",
  "  requests                                 open pilotaanvragen tonen",
  '  activate <id> [--name "Naam"] [--site "Naam"] --confirm',
  "                                           organisatie aanmaken en de contactpersoon uitnodigen",
  "                                           (--name verbetert de organisatienaam, --site de eerste locatie)",
  "  resend-owner <organisatie-id> --confirm  uitnodiging opnieuw mailen naar een eigenaar die nog nooit inlogde",
  "  reject <id> --confirm                    aanvraag afwijzen",
  "  forget-request <id> --confirm            aanvraag definitief wissen (verzoek tot gegevenswissing)",
  "  reset-mfa <e-mail> --confirm             beveiligingsapp(s) van een gebruiker wissen en overal afmelden",
  '  close-org <organisatie-id> --name "Exacte naam" [--by "Naam"] --confirm',
  "                                           einde dienst: organisatie sluiten (alleen lezen en exporteren, 30 dagen)",
  "  org-status <organisatie-id>              open, gesloten, namen verwijderd of gewist (alleen lezen)",
  "",
  "  --env-file <pad>   omgevingsbestand laden (bv. voor productie)",
  "  --confirm          voer het echt uit (zonder dit toont het alleen wat er zou gebeuren)",
].join("\n");

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Splits `--flag=value` and `--flag value`; everything else is positional. */
export function parseOpsArgs(argv: readonly string[]): ParseResult {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (name === "confirm") {
      if (equals !== -1) return { ok: false, message: "--confirm heeft geen waarde." };
      flags.set(name, true);
    } else if (
      name === "site" ||
      name === "name" ||
      name === "env-file" ||
      name === "by"
    ) {
      let value: string | undefined;
      if (equals !== -1) {
        value = arg.slice(equals + 1);
      } else {
        value = argv[index + 1];
        index += 1;
      }
      if (value === undefined || value.trim() === "" || value.startsWith("--")) {
        return { ok: false, message: `--${name} heeft een waarde nodig.` };
      }
      flags.set(name, value.trim());
    } else {
      return { ok: false, message: `Onbekende optie: --${name}` };
    }
  }

  const [name, id, ...extra] = positional;
  if (name === undefined) return { ok: false, message: "Geen commando opgegeven." };
  if (extra.length > 0) {
    return { ok: false, message: `Te veel argumenten: ${extra.join(" ")}` };
  }

  const envFileFlag = flags.get("env-file");
  const envFile = typeof envFileFlag === "string" ? envFileFlag : null;
  const confirm = flags.get("confirm") === true;
  const siteFlag = flags.get("site");
  const site = typeof siteFlag === "string" ? siteFlag : null;
  const nameFlag = flags.get("name");
  const orgName = typeof nameFlag === "string" ? nameFlag : null;
  const byFlag = flags.get("by");
  const by = typeof byFlag === "string" ? byFlag : null;

  if (by !== null && name !== "close-org") {
    return { ok: false, message: "--by hoort alleen bij close-org." };
  }

  if (name === "close-org") {
    if (id === undefined || !UUID.test(id)) {
      return { ok: false, message: "close-org heeft een geldig organisatie-id nodig." };
    }
    if (site !== null) {
      return {
        ok: false,
        message: "close-org kent alleen --name, --by, --confirm en --env-file.",
      };
    }
    // The database checks the same limits; fail early with a clear message.
    if (orgName !== null && orgName.length > 200) {
      return { ok: false, message: "--name mag hoogstens 200 tekens hebben." };
    }
    if (by !== null && by.length > 100) {
      return { ok: false, message: "--by mag hoogstens 100 tekens hebben." };
    }
    return {
      ok: true,
      command: {
        kind: "close-org",
        id: id.toLowerCase(),
        name: orgName,
        by,
        confirm,
        envFile,
      },
    };
  }

  if (name === "org-status") {
    if (id === undefined || !UUID.test(id)) {
      return {
        ok: false,
        message: "org-status heeft een geldig organisatie-id nodig.",
      };
    }
    if (site !== null || orgName !== null || confirm) {
      return { ok: false, message: "org-status kent alleen --env-file." };
    }
    return { ok: true, command: { kind: "org-status", id: id.toLowerCase(), envFile } };
  }

  if (name === "resend-owner") {
    if (id === undefined || !UUID.test(id)) {
      return {
        ok: false,
        message: "resend-owner heeft een geldig organisatie-id nodig.",
      };
    }
    if (site !== null || orgName !== null) {
      return {
        ok: false,
        message: "resend-owner kent alleen --confirm en --env-file.",
      };
    }
    return {
      ok: true,
      command: { kind: "resend-owner", id: id.toLowerCase(), confirm, envFile },
    };
  }

  if (name === "requests") {
    if (id !== undefined)
      return { ok: false, message: "requests heeft geen argumenten." };
    if (site !== null || orgName !== null || confirm) {
      return { ok: false, message: "requests kent alleen --env-file." };
    }
    return { ok: true, command: { kind: "requests", envFile } };
  }

  if (name === "reset-mfa") {
    const email = id?.trim() ?? "";
    if (email.length > 254 || !EMAIL.test(email)) {
      return { ok: false, message: "reset-mfa heeft een geldig e-mailadres nodig." };
    }
    if (site !== null || orgName !== null) {
      return { ok: false, message: "reset-mfa kent alleen --confirm en --env-file." };
    }
    return {
      ok: true,
      command: { kind: "reset-mfa", email: email.toLowerCase(), confirm, envFile },
    };
  }

  if (name === "activate" || name === "reject" || name === "forget-request") {
    if (id === undefined || !UUID.test(id)) {
      return { ok: false, message: `${name} heeft een geldig aanvraag-id nodig.` };
    }
    if (name !== "activate") {
      if (site !== null || orgName !== null) {
        return { ok: false, message: `${name} kent alleen --confirm en --env-file.` };
      }
      return {
        ok: true,
        command: {
          kind: name === "reject" ? "reject" : "forget-request",
          id: id.toLowerCase(),
          confirm,
          envFile,
        },
      };
    }
    // The database checks the same 1-200 characters; fail early with a clear message.
    if (site !== null && site.length > 200) {
      return { ok: false, message: "--site mag hoogstens 200 tekens hebben." };
    }
    if (orgName !== null && orgName.length > 200) {
      return { ok: false, message: "--name mag hoogstens 200 tekens hebben." };
    }
    return {
      ok: true,
      command: {
        kind: "activate",
        id: id.toLowerCase(),
        site,
        name: orgName,
        confirm,
        envFile,
      },
    };
  }

  return { ok: false, message: `Onbekend commando: ${name}` };
}

/** localhost, 127.x.x.x and ::1: a stack on this machine. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "[::1]" ||
    host === "::1" ||
    /^127(\.\d{1,3}){3}$/.test(host)
  );
}

/** The `host[:port]` of a Supabase URL, or null when it isn't a URL. */
export function targetHost(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Anything but a loopback target needs the host typed back before it changes data. */
export function needsHostConfirmation(rawUrl: string): boolean {
  try {
    return !isLoopbackHost(new URL(rawUrl).hostname);
  } catch {
    return true;
  }
}

/** Whether what the operator typed is exactly the target's host. */
export function hostConfirmationMatches(typed: string, rawUrl: string): boolean {
  const host = targetHost(rawUrl);
  return host !== null && typed.trim().toLowerCase() === host;
}

/**
 * Closing an organization needs the exact name typed back on top of `--confirm`
 * (names are case sensitive; surrounding spaces do not count). Returns the
 * refusal, or null when the typed name is the organization's name.
 */
export function closeOrgNameRefusal(
  typed: string | null,
  organizationName: string,
): string | null {
  if (typed === null) {
    return 'Typ de exacte naam van de organisatie terug met --name "Naam" om te bevestigen.';
  }
  if (typed.trim() !== organizationName.trim()) {
    return "De naam komt niet overeen met de organisatie. Let op hoofdletters en leestekens.";
  }
  return null;
}

/** What `rpc_admin_owner_login_info` says about the owner of an organization. */
export interface OwnerLogin {
  closed_at: string | null;
  last_sign_in_at: string | null;
}

/**
 * A fresh invitation goes only to an owner who never logged in, of an organization
 * that is still open. Returns the refusal, or null when the mail may go out.
 */
export function resendOwnerRefusal(owner: OwnerLogin | undefined): string | null {
  if (!owner) return "Geen organisatie met dit id, of ze heeft geen eigenaar.";
  if (owner.closed_at !== null) return "Deze organisatie is gesloten. Niets te doen.";
  if (owner.last_sign_in_at !== null) {
    return "Deze eigenaar heeft al eens ingelogd. Een nieuwe uitnodiging is niet nodig: op de inlogpagina vraagt de eigenaar zelf een code. Beveiligingsapp kwijt? Gebruik reset-mfa.";
  }
  return null;
}

/** What the operator reads after the invitation mail: `mailError` is its error code, or null. */
export function ownerMailReport(
  mailError: string | null,
  organizationId: string,
): string {
  if (mailError !== null) {
    return `LET OP: de uitnodigingsmail is NIET verstuurd (${mailError}). Probeer het over een paar minuten opnieuw met: pnpm ops resend-owner ${organizationId} --confirm`;
  }
  return "Uitnodiging per e-mail verstuurd. De knop werkt 10 minuten; daarna vraagt de eigenaar op de inlogpagina een code met dit e-mailadres. Bij de eerste keer stelt de eigenaar een beveiligingsapp in.";
}

/** Changing commands refuse without `--confirm`; returns the refusal, or null when fine. */
export function confirmRefusal(command: OpsCommand): string | null {
  if (command.kind === "requests" || command.kind === "org-status" || command.confirm) {
    return null;
  }
  return "Niets gewijzigd. Voeg --confirm toe om dit echt uit te voeren.";
}
