import { t } from "@cloxa/i18n";
import { colors } from "@cloxa/ui-tokens";

/**
 * The tablet's own manifest: put on the home screen, it opens the kiosk and not the login
 * page of the employee app (`app/manifest.ts`).
 */
export function GET(): Response {
  return Response.json(
    {
      name: t("kiosk.appName"),
      short_name: t("kiosk.appName"),
      display: "standalone",
      id: "/kiosk",
      start_url: "/kiosk",
      scope: "/kiosk",
      theme_color: colors.light.forest,
      background_color: colors.light.paper,
      icons: [192, 512].map((size) => ({
        src: `/icons/icon-${size}.png`,
        sizes: `${size}x${size}`,
        type: "image/png",
      })),
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
