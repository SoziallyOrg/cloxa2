"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { t } from "@cloxa/i18n";

import { markDoneHere, useAskedOnce } from "@/lib/nav/once";

import { NavBarButton } from "../ui/NavBar";
import { EditPanel } from "../ui/EditPanel";
import { InviteForm, type InviteFormProps } from "./InviteForm";

const TEAM_PATH = "/manage/team";

/** Opens the sheet on arrival (the "Uitnodigen" links on Vandaag). */
const ASKED = "uitnodigen";
/** Says on the Uitgenodigd segment that it was sent; it counts, so each one is said. */
const SENT = "verstuurd";

/**
 * "Uitnodigen" in the navigation bar; the form lives in a sheet. A sent
 * invitation lands on the Uitgenodigd segment, where it can be revoked.
 */
export function InviteSheet(props: Omit<InviteFormProps, "onSent">) {
  const router = useRouter();
  const asked = useAskedOnce(ASKED);
  const [open, setOpen] = useState(false);
  const [wasAsked, setWasAsked] = useState<string | null>(null);
  if (asked !== wasAsked) {
    setWasAsked(asked);
    if (asked !== null) setOpen(true);
  }
  // Remounting the form after every close drops what was typed or picked
  // (role and statute included): each invitation starts as "Medewerker".
  const [formKey, setFormKey] = useState(0);
  // The form that is open now, if any.
  const openForm = useRef<number | null>(null);
  useEffect(() => {
    openForm.current = open ? formKey : null;
  }, [open, formKey]);

  function goToInvited() {
    const search = new URLSearchParams(window.location.search);
    const target =
      `${TEAM_PATH}?toon=uitgenodigd&${SENT}=${Number(search.get(SENT)) + 1}` as Route;
    // An address that only asked for this form, or said the same about the one
    // before, is done with: back does not return to it.
    if (search.has(ASKED) || search.has(SENT)) router.replace(target);
    else router.push(target);
  }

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
          markDoneHere(ASKED);
        }}
        title={t("manageTeam.inviteHeading")}
        closeLabel={t("ui.cancel")}
      >
        <InviteForm
          key={formKey}
          {...props}
          onSent={() => {
            // Closed while it was on its way, and busy with the next one by now:
            // that form stays open with what was typed.
            if (openForm.current !== null && openForm.current !== formKey) return;
            setOpen(false);
            // Or on another page by now.
            if (window.location.pathname === TEAM_PATH) goToInvited();
          }}
        />
      </EditPanel>
    </>
  );
}
