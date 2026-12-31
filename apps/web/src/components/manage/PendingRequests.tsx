"use client";

import { createContext, use, type ReactNode } from "react";

const PendingRequestsContext = createContext(0);

/** The frame's count of open questions (the badge), for parts deeper in the page. */
export function PendingRequestsProvider({
  count,
  children,
}: {
  count: number;
  children: ReactNode;
}) {
  return <PendingRequestsContext value={count}>{children}</PendingRequestsContext>;
}

export function usePendingRequests(): number {
  return use(PendingRequestsContext);
}
