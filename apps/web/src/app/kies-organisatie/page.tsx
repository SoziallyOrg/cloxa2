import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { AuthShell } from "@/components/auth/AuthShell";
import { ChooseOrgRows } from "@/components/auth/ChooseOrgButton";
import { SessionActions } from "@/components/auth/SessionActions";
import { ListItem, Section } from "@/components/ui/List";
import { Notice } from "@/components/ui/Notice";
import { SubmitButton } from "@/components/ui/SubmitButton";
import {
  acceptInvitationAction,
  declineInvitationAction,
} from "@/lib/auth/actions/invitations";
import { requireSignedIn } from "@/lib/auth/context";
import { loadPendingInvitations } from "@/lib/auth/pending-invitations";
import { createClient } from "@/lib/supabase/server";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("chooseOrg.title");

const ROLE_KEY: Record<string, CatalogKey> = {
  owner: "manageTeam.roleOwner",
  admin: "manageTeam.roleAdmin",
  manager: "manageTeam.roleManager",
  employee: "manageTeam.roleEmployee",
};

export default async function ChooseOrganizationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireSignedIn();
  const memberships = context.kind === "none" ? [] : context.memberships;
  const pending = await loadPendingInvitations(await createClient());
  if (memberships.length < 2 && pending.length === 0) redirect("/start");
  const failed = (await searchParams)["fout"] === "1";

  return (
    <AuthShell
      tone="grouped"
      title={t("chooseOrg.title")}
      {...(context.kind === "member"
        ? { above: <BackToOrganization name={context.membership.organizationName} /> }
        : {})}
      intro={
        <p className="text-body text-ink-2">
          {pending.length > 0 ? t("chooseOrg.invitationsIntro") : t("chooseOrg.intro")}
        </p>
      }
    >
      {failed ? <Notice tone="error">{t("chooseOrg.answerError")}</Notice> : null}

      {pending.length > 0 ? (
        <Section header={t("chooseOrg.invitationsHeading")}>
          {pending.map((invitation) => (
            <ListItem key={invitation.id}>
              <p className="text-headline break-words">
                {t("chooseOrg.invitation", {
                  organization: invitation.organizationName,
                })}
              </p>
              {ROLE_KEY[invitation.role] ? (
                <p className="text-subhead text-ink-2">
                  {t("chooseOrg.invitationRole", {
                    role: t(ROLE_KEY[invitation.role]!).toLocaleLowerCase("nl-BE"),
                  })}
                </p>
              ) : null}
              <div className="flex flex-col gap-3 pt-3">
                <form action={acceptInvitationAction}>
                  <input type="hidden" name="invitationId" value={invitation.id} />
                  <SubmitButton
                    wide
                    aria-label={t("chooseOrg.acceptLabel", {
                      organization: invitation.organizationName,
                    })}
                  >
                    {t("chooseOrg.accept")}
                  </SubmitButton>
                </form>
                <form action={declineInvitationAction}>
                  <input type="hidden" name="invitationId" value={invitation.id} />
                  <SubmitButton
                    variant="secondary"
                    wide
                    aria-label={t("chooseOrg.declineLabel", {
                      organization: invitation.organizationName,
                    })}
                  >
                    {t("chooseOrg.decline")}
                  </SubmitButton>
                </form>
              </div>
            </ListItem>
          ))}
        </Section>
      ) : null}

      {memberships.length > 0 ? (
        <ChooseOrgRows
          {...(pending.length > 0
            ? { header: t("chooseOrg.organizationsHeading") }
            : {})}
          items={memberships.map((membership) => {
            const role = ROLE_KEY[membership.role]
              ? t(ROLE_KEY[membership.role]!)
              : undefined;
            const current =
              context.kind === "member" &&
              context.membership.organizationId === membership.organizationId;
            return {
              id: membership.id,
              organizationId: membership.organizationId,
              name: membership.organizationName,
              subtitle: current
                ? [role, t("chooseOrg.currentOrganization")].filter(Boolean).join(" · ")
                : role,
            };
          })}
        />
      ) : null}
      <SessionActions />
    </AuthShell>
  );
}

/** The quiet way out for someone who only came to look (the style of `NavBar`'s back link). */
function BackToOrganization({ name }: { name: string }) {
  return (
    <Link
      href="/start"
      className="focus-ring -ml-3 inline-flex min-h-bar-button max-w-full min-w-0 items-center gap-2 self-start rounded-control px-3 text-body font-semibold text-forest pressable hover:bg-fill"
    >
      <ArrowLeft aria-hidden="true" className="size-5 shrink-0" strokeWidth={2.25} />
      <span className="truncate">{t("chooseOrg.backTo", { organization: name })}</span>
    </Link>
  );
}
