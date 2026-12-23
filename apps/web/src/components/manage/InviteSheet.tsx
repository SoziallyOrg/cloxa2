"use client";

import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { t } from "@cloxa/i18n";

import { dropFromAddress } from "@/lib/nav/address";

import { NavBarButton } from "../ui/NavBar";
import { EditPanel } from "../ui/EditPanel";
import { InviteForm, type InviteFormProps } from "./InviteForm";

const TEAM_PATH = "/manage/team";

/** `?uitnodigen=1` asked for the sheet once. */
const forgetArrival = () => dropFromAddress("uitnodigen");

export interface InviteSheetProps extends Omit<InviteFormProps, "onSent"> {
  /** The page was opened with `?uitnodigen=1` (the link on Vandaag). */
  openOnArrival: boolean;
}

/**
 * "Uitnodigen" in the navigation bar; the form lives in a sheet. A sent
 * invitation lands on the Uitgenodigd segment, where it can be revoked.
 */
export function InviteSheet({ openOnArrival, ...props }: InviteSheetProps) {
  const router = useRouter();
  // The address counts too: a page restored by "back" may still carry the old
  // boolean after the parameter is gone.
  const asked = useSearchParams().has("uitnodigen") && openOnArrival;
  const [open, setOpen] = useState(false);
  const [wasAsked, setWasAsked] = useState(false);
  if (asked !== wasAsked) {
    setWasAsked(asked);
    if (asked) setOpen(true);
  }
  // Remounting the form after every close drops what was typed or picked
  // (role and statute included): each invitation starts as "Medewerker".
  const [formKey, setFormKey] = useState(0);

  return (
    <>
      <NavBarButton strong aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t("manageTeam.inviteAction")}
      </NavBarButton>
      <EditPanel
        open={open}
        onClose={() => {
          setOpen(false);
          setFormKey((key) => key + 1);
          forgetArrival();
        }}
        title={t("manageTeam.inviteHeading")}
        closeLabel={t("ui.cancel")}
      >
        <InviteForm
          key={formKey}
          {...props}
          onSent={() => {
            setOpen(false);
            // Closed while it was on its way, and on another page by now.
            if (window.location.pathname !== TEAM_PATH) return;
            forgetArrival();
            router.push(`${TEAM_PATH}?toon=uitgenodigd&verstuurd=1` as Route);
          }}
        />
      </EditPanel>
    </>
  );
}
