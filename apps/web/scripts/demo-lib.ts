/**
 * The made-up company of the closed preview: who works there, and what they clocked.
 * Pure and repeatable: the same day always gives the same times, so running the demo
 * script again only adds what is new.
 */
export const DEMO_ORG = "Bakkerij De Korenaar (demo)";
export const DEMO_SITES = ["Winkel Markt (demo)", "Atelier Haven (demo)"] as const;
/** How far back the made-up hours go. */
export const DEMO_DAYS = 42;

export type DemoEventType = "clock_in" | "break_start" | "break_end" | "clock_out";
export interface DemoEvent {
  type: DemoEventType;
  at: Date;
}
type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type Block = { start: string; end: string };
export type DemoPattern = Partial<Record<Weekday, Block[]>>;

export interface DemoPerson {
  code: string;
  name: string;
  statute: "bediende" | "arbeider" | "student" | "flexi" | "interim";
  site: 0 | 1;
  pattern: DemoPattern;
  /** Left the last shift open: something for "aandacht" on Vandaag. */
  forgets?: true;
}

const days = (names: readonly Weekday[], start: string, end: string): DemoPattern =>
  Object.fromEntries(names.map((name) => [name, [{ start, end }]]));
const WORKDAYS = ["mon", "tue", "wed", "thu", "fri"] as const;

/** The person with a login of their own, when an address is given for one. */
export const DEMO_EMPLOYEE: DemoPerson = {
  code: "B-101",
  name: "Jan Demo",
  statute: "bediende",
  site: 0,
  pattern: days(WORKDAYS, "08:00", "16:30"),
};

export const DEMO_TEAM: readonly DemoPerson[] = [
  {
    code: "B-102",
    name: "Amina Peeters",
    statute: "bediende",
    site: 0,
    pattern: days(WORKDAYS, "08:30", "17:00"),
  },
  {
    code: "A-201",
    name: "Bram Maes",
    statute: "arbeider",
    site: 1,
    pattern: days(["tue", "wed", "thu", "fri", "sat"], "05:00", "13:00"),
  },
  {
    code: "A-202",
    name: "Mohamed El Idrissi",
    statute: "arbeider",
    site: 1,
    pattern: days(["mon", "tue", "thu", "fri", "sat"], "06:00", "14:00"),
  },
  {
    code: "S-301",
    name: "Chiara Vos",
    statute: "student",
    site: 0,
    pattern: days(["wed", "sat", "sun"], "10:00", "15:00"),
  },
  {
    code: "F-401",
    name: "Lotte De Smet",
    statute: "flexi",
    site: 0,
    pattern: days(["fri", "sat", "sun"], "12:00", "18:30"),
  },
  {
    code: "B-103",
    name: "Driss Aerts",
    statute: "bediende",
    site: 0,
    pattern: days(WORKDAYS, "09:30", "18:00"),
    forgets: true,
  },
  {
    code: "I-501",
    name: "Sofie Janssens",
    statute: "interim",
    site: 1,
    pattern: days(["mon", "wed", "fri"], "13:00", "21:00"),
  },
];

const MINUTE = 60_000;
const DAY_KEY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Brussels",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const HOUR_MINUTE = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Brussels",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const WEEKDAYS: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export const dayKey = (at: Date): string => DAY_KEY.format(at);

/** `key` moved by whole days (`YYYY-MM-DD`). */
export function shiftDay(key: string, by: number): string {
  return new Date(Date.parse(`${key}T12:00:00Z`) + by * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** A Brussels wall-clock time on a day. The demo has no hours at night, so no DST gaps. */
export function brusselsTime(key: string, minutes: number): Date {
  const naive = Date.parse(`${key}T00:00:00Z`) + minutes * MINUTE;
  for (const offset of [1, 2]) {
    const guess = new Date(naive - offset * 60 * MINUTE);
    const [hh = "0", mm = "0"] = HOUR_MINUTE.format(guess).split(":");
    if (Number(hh) * 60 + Number(mm) === minutes) return guess;
  }
  throw new Error(`No such time on ${key}`);
}

const toMinutes = (clock: string): number => {
  const [hh = 0, mm = 0] = clock.split(":").map(Number);
  return hh * 60 + mm;
};

/** A few minutes early or late, always the same for this person, day and moment. */
function jitter(seed: string, spread: number): number {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return ((hash >>> 0) % (2 * spread + 1)) - spread;
}

export function dayEvents(person: DemoPerson, key: string): DemoEvent[] {
  const weekday = WEEKDAYS[new Date(`${key}T12:00:00Z`).getUTCDay()]!;
  return (person.pattern[weekday] ?? []).flatMap(({ start, end }) => {
    const from = toMinutes(start);
    const to = toMinutes(end);
    const at = (minutes: number, moment: string, spread = 6) =>
      brusselsTime(key, minutes + jitter(`${person.code} ${key} ${moment}`, spread));
    const middle = Math.round((from + to) / 2);
    const withBreak = to - from >= 6 * 60;
    return [
      { type: "clock_in" as const, at: at(from, "in") },
      ...(withBreak
        ? [
            { type: "break_start" as const, at: at(middle, "pause") },
            { type: "break_end" as const, at: at(middle + 30, "back", 4) },
          ]
        : []),
      { type: "clock_out" as const, at: at(to, "out", 9) },
    ];
  });
}

const FOLLOWS: Record<DemoEventType | "nothing", readonly DemoEventType[]> = {
  nothing: ["clock_in"],
  clock_out: ["clock_in"],
  clock_in: ["break_start", "clock_out"],
  break_end: ["break_start", "clock_out"],
  break_start: ["break_end"],
};

/**
 * What is still missing for this person up to `now`, after `last` (their newest
 * registration, also one that a tester made). Never before it, and never a step that
 * cannot follow the one before.
 */
export function missingEvents(
  person: DemoPerson,
  last: DemoEvent | null,
  now: Date,
  /** Leave today to the person themselves (the one with a login). */
  upToYesterday = false,
): DemoEvent[] {
  const today = dayKey(now);
  const first = last ? dayKey(last.at) : shiftDay(today, -DEMO_DAYS);
  const end = upToYesterday ? shiftDay(today, -1) : today;
  const planned: DemoEvent[] = [];
  for (let key = first; key <= end; key = shiftDay(key, 1)) {
    planned.push(...dayEvents(person, key));
  }
  const past = planned.filter(({ at }) => at <= now && (last === null || at > last.at));
  if (person.forgets) {
    // Only the newest finished shift stays open; the next run closes it.
    const ends = past.filter(
      ({ type, at }) => type === "clock_out" && dayKey(at) < today,
    );
    const forgotten = ends.at(-1);
    if (forgotten && !past.some(({ at }) => at > forgotten.at)) {
      past.splice(past.indexOf(forgotten), 1);
    }
  }

  const events: DemoEvent[] = [];
  let state: DemoEventType | "nothing" = last?.type ?? "nothing";
  let at: Date | null = last?.at ?? null;
  const add = (event: DemoEvent) => {
    events.push(event);
    state = event.type;
    at = event.at;
  };
  for (const event of past) {
    // A shift left open on an earlier day ends before the next one begins.
    if (event.type === "clock_in" && at !== null && dayKey(at) < dayKey(event.at)) {
      const after = (minutes: number) => new Date(at!.getTime() + minutes * MINUTE);
      if (state === "break_start") add({ type: "break_end", at: after(30) });
      if (FOLLOWS[state].includes("clock_out")) {
        add({ type: "clock_out", at: after(4 * 60) });
      }
    }
    if (FOLLOWS[state].includes(event.type) && (at === null || event.at > at)) {
      add(event);
    }
  }
  return events;
}

export interface DemoOptions {
  owner: string;
  employee: string | null;
  envFile: string | null;
  confirm: boolean;
}

export const DEMO_USAGE = `Gebruik:
  pnpm demo --owner <e-mail> [--employee <e-mail>] [--env-file <pad>] --confirm

  --owner      je eigen adres: logt in als eigenaar van "${DEMO_ORG}"
  --employee   een tweede adres van jou: logt in als medewerker ${DEMO_EMPLOYEE.name}
  Opnieuw draaien vult alleen de dagen sinds de vorige keer aan.`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseDemoArgs(
  args: readonly string[],
): { ok: true; options: DemoOptions } | { ok: false; message: string } {
  const values: Record<string, string> = {};
  let confirm = false;
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index]!;
    if (name === "--") continue;
    if (name === "--confirm") {
      confirm = true;
      continue;
    }
    const value = args[index + 1];
    if (!["--owner", "--employee", "--env-file"].includes(name) || !value) {
      return { ok: false, message: `Onbekend of onvolledig: ${name}` };
    }
    values[name] = value;
    index += 1;
  }
  const owner = values["--owner"]?.toLowerCase();
  const employee = values["--employee"]?.toLowerCase() ?? null;
  if (!owner || !EMAIL.test(owner) || (employee !== null && !EMAIL.test(employee))) {
    return { ok: false, message: "Geef met --owner een geldig e-mailadres." };
  }
  if (owner === employee) {
    return { ok: false, message: "Eigenaar en medewerker hebben elk een eigen adres." };
  }
  return {
    ok: true,
    options: { owner, employee, envFile: values["--env-file"] ?? null, confirm },
  };
}

/** Set by hand on the database of a preview, see docs/preview.md. */
export const PREVIEW_MARK = "cloxa-preview";

/**
 * Why the demo may not be written here, or null. Demo hours are made up behind the
 * back of the append-only rules, so never next to a real company, and never in the
 * still empty database of production: only where somebody said it is a preview.
 */
export function demoRefusal(input: {
  /** The comment on the database itself. */
  mark: string | null;
  apiHost: string;
  databaseUser: string;
  databaseHost: string;
  organizations: readonly string[];
}): string | null {
  const local = (host: string) => ["127.0.0.1", "localhost", "[::1]"].includes(host);
  if (local(input.apiHost) !== local(input.databaseHost)) {
    return "De API en de database horen niet bij hetzelfde project.";
  }
  if (local(input.apiHost)) return null;
  // <ref>.supabase.co with db.<ref>.supabase.co, or postgres.<ref> on the pooler.
  const ref = input.apiHost.split(".")[0]!;
  if (
    input.databaseHost !== `db.${ref}.supabase.co` &&
    !(
      input.databaseHost.endsWith(".pooler.supabase.com") &&
      input.databaseUser === `postgres.${ref}`
    )
  ) {
    return "De API en de database horen niet bij hetzelfde project.";
  }
  const other = input.organizations.filter((name) => name !== DEMO_ORG).length;
  if (other > 0) {
    return `Hier staat al ${other} andere organisatie: de demo komt alleen in een lege database.`;
  }
  return input.mark === PREVIEW_MARK
    ? null
    : `Deze database is niet gemarkeerd als preview. Is het er echt een? Voer dan één keer uit in de SQL-editor van dat project: comment on database postgres is '${PREVIEW_MARK}';`;
}
