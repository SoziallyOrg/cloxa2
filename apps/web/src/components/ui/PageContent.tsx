import type { ReactNode } from "react";

import { cx } from "./cx";

export interface PageContentProps {
  children: ReactNode;
  className?: string;
}

/**
 * Wraps one page's content (in `page.tsx`, never a layout). Pages never
 * slide: the shell stays still and the content swaps in place. This is only
 * the `min-w-0` wrapper that lets wide content shrink inside the frame.
 */
export function PageContent({ children, className }: PageContentProps) {
  return <div className={cx("min-w-0", className)}>{children}</div>;
}
