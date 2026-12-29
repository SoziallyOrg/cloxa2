import type { Metadata } from "next";
import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

export const metadata: Metadata = {
  title: t("kiosk.appName"),
  manifest: "/kiosk/manifest.webmanifest",
};

export default function KioskLayout({ children }: { children: ReactNode }) {
  return children;
}
