import type { Metadata } from "next";

import { t, type CatalogKey } from "@cloxa/i18n";

/**
 * "Mijn uren | Cloxa": the browser tab, and what a screen reader says after going to
 * another page (Next announces the title only when it changes). Never a person's name:
 * titles end up in the browser history.
 */
export function pageTitle(key: CatalogKey): Metadata {
  return { title: `${t(key)} | ${t("common.appName")}` };
}
