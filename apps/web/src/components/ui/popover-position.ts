/**
 * Where a popover goes when CSS anchor positioning is not available (older
 * Safari and Firefox): under the trigger, flipped above it when there is no
 * room below and more room above. Pure, so the arithmetic is tested; the
 * component only measures and applies.
 */

export interface PopoverRect {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface PopoverPlacementInput {
  trigger: PopoverRect;
  /** The panel's measured size. */
  panel: { readonly width: number; readonly height: number };
  viewport: { readonly width: number; readonly height: number };
  /** `start`: the panel's left edge meets the trigger's; `end`: the right edges meet. */
  align: "start" | "end";
  gap?: number;
  /** Space kept free at the viewport edge. */
  margin?: number;
}

export interface PopoverPlacement {
  top: number;
  left: number;
  /** The most the panel may be tall here, so a long list scrolls instead of leaving the screen. */
  maxHeight: number;
  placement: "below" | "above";
}

export function placePopover({
  trigger,
  panel,
  viewport,
  align,
  gap = 6,
  margin = 8,
}: PopoverPlacementInput): PopoverPlacement {
  const below = viewport.height - trigger.bottom - gap - margin;
  const above = trigger.top - gap - margin;
  const placement = panel.height > below && above > below ? "above" : "below";
  const room = Math.max(0, placement === "below" ? below : above);
  const height = Math.min(panel.height, room);

  const top = placement === "below" ? trigger.bottom + gap : trigger.top - gap - height;

  const wanted = align === "start" ? trigger.left : trigger.right - panel.width;
  const left = Math.min(
    Math.max(wanted, margin),
    Math.max(margin, viewport.width - panel.width - margin),
  );

  return { top, left, maxHeight: room, placement };
}
