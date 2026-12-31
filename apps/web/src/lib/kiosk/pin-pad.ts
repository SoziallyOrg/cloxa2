/**
 * Pure PIN pad input (touch keys and a physical keyboard/numpad share it).
 * Only the length is limited here; which PINs are valid is decided by the
 * database, and this must stay identical to it (4 to 6 digits).
 */
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 6;

/** The pin after a key: a digit appends (up to 6), Backspace drops the last digit. */
export function applyPadKey(pin: string, key: string): string {
  if (key === "Backspace") return pin.slice(0, -1);
  if (/^[0-9]$/.test(key) && pin.length < PIN_MAX_LENGTH) return pin + key;
  return pin;
}
