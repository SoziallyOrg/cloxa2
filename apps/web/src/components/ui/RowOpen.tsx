"use client";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";

/**
 * "Bekijken" at the end of a table row: says that the row opens, and is the
 * row's one keyboard stop. The whole row reacts to the mouse as well (see
 * `Tr`), so this looks like a label, not like another big button.
 */
export function RowOpen({
  label,
  open,
  onToggle,
}: {
  /** What opens, starting with the visible word: `ui.viewNamed` or a text of its own. */
  label: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={open}
      onClick={(event) => {
        // The row listens for clicks too; and a double click is one choice.
        event.stopPropagation();
        if (event.detail > 1) return;
        onToggle();
      }}
      className={cx(
        "focus-ring -my-2 inline-flex min-h-touch-target items-center rounded-control px-3 text-subhead font-semibold whitespace-nowrap text-forest pressable hover:bg-fill",
        open && "bg-fill",
      )}
    >
      {t("ui.view")}
    </button>
  );
}
