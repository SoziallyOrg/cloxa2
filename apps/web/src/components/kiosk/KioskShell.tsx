import type { ReactNode } from "react";

import { Logo } from "../brand/Logo";
import { cx } from "../ui/cx";

/** The tablet's brand bar, for as long as it belongs to nobody (pairing, loading). */
function KioskHeader() {
  return (
    <header className="on-forest flex items-center bg-forest px-6 py-5 text-white md:px-10">
      <Logo size="lg" tone="on-forest" />
    </header>
  );
}

/** Header plus content on paper: for the name tiles, the PIN pad and the setup screens. */
export function KioskShell({
  children,
  top,
  className,
}: {
  children: ReactNode;
  /** A paired tablet's own bar (`KioskTop`) instead of the logo. */
  top?: ReactNode;
  className?: string;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      {top ?? <KioskHeader />}
      <div className={cx("flex flex-1 flex-col", className)}>{children}</div>
    </div>
  );
}
