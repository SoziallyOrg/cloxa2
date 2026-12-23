import { cx } from "./cx";

/**
 * How results look while the server works on new ones: they stay readable and
 * dim, but only after a moment, so a quick answer never flickers.
 */
export function busyClass(pending: boolean): string {
  return cx(
    "transition-opacity duration-(--duration-popover)",
    pending && "opacity-60 delay-150",
  );
}
