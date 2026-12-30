/** What someone types in a time field, made into a time. Pure, always 24 hours. */

const DIGITS_ONLY = /[^\d:]/g;

const pad = (value: number) => String(value).padStart(2, "0");

/** "8:30" and "08:30" are "08:30"; anything else is no time (yet). */
export function parseTime(text: string): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? `${pad(hours)}:${pad(minutes)}` : null;
}

/**
 * The text while typing: the colon comes by itself after the hours, so "0830" and "830"
 * become "08:30" and "8:30". What was typed is never thrown away, only the rest.
 */
export function formatTyping(raw: string): string {
  // "8.30" and "8u30" are ways to write it too.
  const text = raw.replace(/[.,uh ]/gi, ":").replace(DIGITS_ONLY, "");
  const colon = text.indexOf(":");
  if (colon > 0) {
    const minutes = text.slice(colon + 1).replaceAll(":", "");
    return `${text.slice(0, colon).slice(0, 2)}:${minutes.slice(0, 2)}`;
  }
  const digits = text.replaceAll(":", "").slice(0, 4);
  if (digits.length <= 2) return digits;
  // Three digits: "083" is on its way to 08:3x, "830" cannot be 83 hours. "2400" and
  // "2530" stay 24:00 and 25:30: never another time than the one that was typed.
  const split = Number(digits[0]) >= 3 ? 1 : 2;
  return `${digits.slice(0, split)}:${digits.slice(split, split + 2)}`;
}

/** On leaving the field: only hours ("8", "08:") are the whole hour, 24:00 is midnight. */
export function finishTyping(text: string): string {
  if (/^24(:|:00)?$/.test(text)) return "00:00";
  const hours = /^(\d{1,2}):?$/.exec(text);
  return (hours ? parseTime(`${hours[1]}:00`) : parseTime(text)) ?? text;
}

/** The time with another hour or other minutes; what is not there yet is 0. */
export function withPart(
  value: string,
  part: { readonly hours: number } | { readonly minutes: number },
): string {
  const [hours = 0, minutes = 0] = (parseTime(value) ?? "00:00").split(":").map(Number);
  return "hours" in part
    ? `${pad(part.hours)}:${pad(minutes)}`
    : `${pad(hours)}:${pad(part.minutes)}`;
}

/** The arrow keys: to the next or the previous five minutes, around midnight too. */
export function stepTime(value: string, direction: 1 | -1): string {
  const [hours = 0, minutes = 0] = (parseTime(value) ?? "00:00").split(":").map(Number);
  const now = hours * 60 + minutes;
  const next =
    direction === 1 ? Math.floor(now / 5) * 5 + 5 : Math.ceil(now / 5) * 5 - 5;
  const day = (next + 1440) % 1440;
  return `${pad(Math.floor(day / 60))}:${pad(day % 60)}`;
}
