/**
 * A row or card that can be chosen as a whole: a shade under the mouse and while it
 * is held, never see-through (docs/design.md, "Motion and navigation"). Buttons and
 * links in a text use the `pressable` utility.
 */
export const PRESSABLE_SURFACE =
  "transition-colors duration-(--duration-feedback) hover:bg-fill active:bg-pressed active:duration-0";
