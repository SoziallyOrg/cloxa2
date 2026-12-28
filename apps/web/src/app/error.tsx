"use client";

import { usePathname } from "next/navigation";

import { SavedClock } from "@/components/offline/SavedClock";
import { ErrorView } from "@/components/ui/ErrorView";

export default function ErrorPage({ retry }: { error: Error; retry: () => void }) {
  // The frame of `/app` itself failed: `app/error.tsx` only catches its pages.
  const inApp = /^\/app(\/|$)/.test(usePathname());
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-readable flex-col">
      <ErrorView onRetry={retry}>{inApp ? <SavedClock /> : null}</ErrorView>
    </main>
  );
}
