import { redirect } from "next/navigation";
import { MapPin } from "lucide-react";

import { t } from "@cloxa/i18n";

import { NewSite, SiteRow } from "@/components/manage/SiteSheets";
import { EmptyState } from "@/components/ui/EmptyState";
import { Section } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageTransition } from "@/components/ui/PageTransition";
import { requireManager } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import { createSiteAction, updateSiteAction } from "./actions";

/** Owners and admins: the organization's locations. A location is deactivated, never deleted. */
export default async function ManageSitesPage() {
  const context = await requireManager();
  if (context.membership.role !== "owner" && context.membership.role !== "admin") {
    redirect("/manage/meer");
  }
  await previewHold();
  const supabase = await createClient();

  const { data: sites, error } = await supabase
    .from("sites")
    .select("id, name, active")
    .eq("organization_id", context.membership.organizationId)
    .order("name");
  if (error) throw new Error(`sites_unavailable:${error.code}`);

  return (
    <PageTransition>
      <NavBar
        title={t("manageSites.heading")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
        trailing={<NewSite action={createSiteAction} />}
      />
      <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <p className="-mt-2 max-w-readable text-subhead text-ink-2">
          {t("manageSites.intro")}
        </p>
        {sites.length === 0 ? (
          <div className="rounded-card bg-card shadow-card">
            <EmptyState
              icon={MapPin}
              title={t("manageSites.emptyTitle")}
              body={t("manageSites.intro")}
            />
          </div>
        ) : (
          <div className="max-w-readable">
            <Section>
              {sites.map((site) => (
                <SiteRow
                  key={site.id}
                  siteId={site.id}
                  name={site.name}
                  active={site.active}
                  action={updateSiteAction}
                />
              ))}
            </Section>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
