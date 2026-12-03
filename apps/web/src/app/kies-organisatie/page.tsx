import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { AuthShell } from "@/components/auth/AuthShell";
import { SessionActions } from "@/components/auth/SessionActions";
import { Button } from "@/components/ui/Button";
import { ListItem, Row, Section } from "@/components/ui/List";
import { Notice } from "@/components/ui/Notice";
import {
  acceptInvitationAction,
  declineInvitationAction,
} from "@/lib/auth/actions/invitations";
import { chooseOrganization } from "@/lib/auth/actions/session";
import { requireSignedIn } from "@/lib/auth/context";
import { loadPendingInvitations } from "@/lib/auth/pending-invitations";
import { createClient } from "@/lib/supabase/server";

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
                  <Button
                    type="submit"
                    wide
                    aria-label={t("chooseOrg.acceptLabel", {
                      organization: invitation.organizationName,
                    })}
                  >
                    {t("chooseOrg.accept")}
                  </Button>
                </form>
                <form action={declineInvitationAction}>
                  <input type="hidden" name="invitationId" value={invitation.id} />
                  <Button
                    type="submit"
                    variant="secondary"
                    wide
                    aria-label={t("chooseOrg.declineLabel", {
                      organization: invitation.organizationName,
                    })}
                  >
                    {t("chooseOrg.decline")}
                  </Button>
                </form>
              </div>
            </ListItem>
          ))}
        </Section>
      ) : null}

      {memberships.length > 0 ? (
        <>
          {/* One form per organization; the rows submit them via `form=` (a form can't sit in a list). */}
          {memberships.map((membership) => (
            <form
              key={membership.id}
              id={`org-${membership.id}`}
              action={chooseOrganization}
              hidden
            >
              <input
                type="hidden"
                name="organizationId"
                value={membership.organizationId}
              />
            </form>
          ))}
          <Section
            {...(pending.length > 0
              ? { header: t("chooseOrg.organizationsHeading") }
              : {})}
          >
            {memberships.map((membership) => (
              <Row
                key={membership.id}
                type="submit"
                form={`org-${membership.id}`}
                icon={Building2}
                title={membership.organizationName}
                chevron
              />
            ))}
          </Section>
        </>
      ) : null}
      <SessionActions />
    </AuthShell>
  );
}
