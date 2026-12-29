import { redirect } from "next/navigation";
import { MapPin } from "lucide-react";

import { t } from "@cloxa/i18n";

import { NewSite, SiteCard } from "@/components/manage/SiteSheets";
import { EmptyState } from "@/components/ui/EmptyState";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { TaskCardList } from "@/components/ui/TaskCards";
import { requireManager } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import { createSiteAction, updateSiteAction } from "./actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("manageSites.heading");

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
    <PageContent>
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
          <TaskCardList label={t("manageSites.heading")}>
            {sites.map((site) => (
              <SiteCard
                key={site.id}
                siteId={site.id}
                name={site.name}
                active={site.active}
                action={updateSiteAction}
              />
            ))}
          </TaskCardList>
        )}
      </div>
    </PageContent>
  );
}
