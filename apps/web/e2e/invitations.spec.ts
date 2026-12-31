import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  BAKERY_ORG,
  BAKERY_SITE,
  button,
  enrolTotp,
  MODULES_ORG,
  MODULES_OWNER,
  newActorPage,
  OWNER,
  runTag,
  teamRow,
} from "./onboarding-support";
import { acceptInviteLink, collectConsoleErrors, loginWithEmailCode } from "./support";

/**
 * Invitations (ADR 012, P18), in two organizations: the demo bakery and the
 * "Modules Test" organization, each with its dedicated e2e owner.
 *
 * 1. The bakery's owner invites two new logins. The form asks for a site (an
 *    error without one) and explains the roles. A resend within a minute is
 *    refused, a later one goes out. Inviting someone who already has a login
 *    elsewhere shows the same message as inviting a new address: the UI never
 *    says whether a login exists.
 * 2. Both invitees open their invitation link (a first login joins the bakery on
 *    its own). Only the link works for them: until then they have no confirmed login.
 * 3. The other organization's owner invites them too. A login that already
 *    works somewhere is never joined silently: a notice in /app links to
 *    /kies-organisatie, where it answers; the bakery stays usable meanwhile.
 *    One declines and stays where it was; one accepts and then chooses between
 *    the two organizations.
 *
 * Addresses and names carry a per-run tag. Leftover people are cleared by
 * `supabase db reset`. Mailpit only; nothing leaves the machine.
 */
const SENT = "De uitnodiging is verstuurd.";
const RESENT = "De uitnodiging is opnieuw verstuurd.";
const TOO_SOON =
  "Wacht even. Je kunt de uitnodiging pas na een minuut opnieuw versturen.";
/** A login that already works in the Modules organization (read-only here, never signed in). */
const EXISTING_LOGIN = "modules-e2e@demo.test";

/** Opens "Uitnodigen" and fills name and e-mail; the caller picks sites and submits. */
async function openInvite(page: Page, name: string, email: string): Promise<Locator> {
  await page.goto("/manage/team");
  await button(page, "Uitnodigen").click();
  const dialog = page.getByRole("dialog", { name: "Medewerker uitnodigen" });
  await dialog.getByLabel("Naam", { exact: true }).fill(name);
  await dialog.getByLabel("E-mailadres").fill(email);
  return dialog;
}

const submitInvite = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Uitnodiging versturen", exact: true }).click();

/** The notice after a sent invitation, on the "Uitgenodigd" segment. */
async function expectSent(page: Page): Promise<string> {
  const notice = page.getByText(SENT);
  await expect(notice).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/manage\/team\?toon=uitgenodigd/);
  return (await notice.innerText()).trim();
}

async function inviteAtSite(
  page: Page,
  name: string,
  email: string,
  siteName: string,
): Promise<string> {
  const dialog = await openInvite(page, name, email);
  await dialog.getByRole("checkbox", { name: siteName }).check();
  await submitInvite(dialog);
  return expectSent(page);
}

test("invitations: site picker, resend, same answer for every address, accept and decline", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const tag = runTag();
  const emailDecline = `e2e-onb-weiger-${tag}@demo.test`;
  const emailAccept = `e2e-onb-aanvaard-${tag}@demo.test`;
  const nameDecline = `E2E Weigeraar ${tag}`;
  const nameAccept = `E2E Aanvaarder ${tag}`;
  const bakery = await newActorPage(browser);
  const bakeryErrors = collectConsoleErrors(bakery);

  await enrolTotp(bakery, OWNER);

  // 1a. The form: roles are explained, and a site is required.
  const form = await openInvite(bakery, nameDecline, emailDecline);
  await expect(form).toContainText(
    "Leidinggevenden en beheerders loggen in met een extra code",
  );
  await submitInvite(form);
  await expect(form.getByText("Kies minstens één locatie.")).toBeVisible({
    timeout: 15_000,
  });
  await form.getByRole("checkbox", { name: BAKERY_SITE }).check();
  await submitInvite(form);
  await expectSent(bakery);
  const sentAt = Date.now();
  const declineRow = teamRow(bakery, emailDecline);
  await expect(declineRow).toBeVisible();

  // 1b. A resend right after the invitation is refused, a later one goes out.
  await declineRow.getByRole("button", { name: "Opnieuw versturen" }).click();
  await expect(declineRow.getByText(TOO_SOON)).toBeVisible({ timeout: 15_000 });

  // The second invitee, then an address that already has a login elsewhere:
  // the same answer both times (and the extra invitation is taken back).
  const newAddressNotice = await inviteAtSite(
    bakery,
    nameAccept,
    emailAccept,
    BAKERY_SITE,
  );
  await bakery.goto("/manage/team");
  const existingNotice = await inviteAtSite(
    bakery,
    `E2E Bestaande login ${tag}`,
    EXISTING_LOGIN,
    BAKERY_SITE,
  );
  expect(existingNotice).toBe(newAddressNotice);
  const existingRow = teamRow(bakery, EXISTING_LOGIN);
  await expect(existingRow).toBeVisible();
  await existingRow.getByRole("button", { name: "Intrekken" }).click();
  await bakery
    .getByRole("alertdialog", { name: "Uitnodiging intrekken?" })
    .getByRole("button", { name: "Intrekken" })
    .click();
  await expect(teamRow(bakery, EXISTING_LOGIN)).toHaveCount(0, { timeout: 15_000 });

  // The resend becomes possible one minute after the invitation.
  await bakery.waitForTimeout(Math.max(0, 62_000 - (Date.now() - sentAt)));
  await bakery.goto("/manage/team?toon=uitgenodigd");
  const resendRow = teamRow(bakery, emailDecline);
  await resendRow.getByRole("button", { name: "Opnieuw versturen" }).click();
  await expect(resendRow.getByText(RESENT)).toBeVisible({ timeout: 15_000 });

  // 2. Both invitees log in, one with the button in the invitation and one with a code
  // from the login page (what is left once the button has expired): a first login joins
  // the bakery without asking.
  const decliner = await newActorPage(browser);
  const accepter = await newActorPage(browser);
  await acceptInviteLink(decliner, emailDecline);
  await expect(decliner).toHaveURL(/\/app$/, { timeout: 20_000 });
  await loginWithEmailCode(accepter, emailAccept);
  await expect(accepter).toHaveURL(/\/app$/, { timeout: 20_000 });

  // 3. The other organization invites both. With one site the box is ticked already.
  const modules = await newActorPage(browser);
  const modulesErrors = collectConsoleErrors(modules);
  await enrolTotp(modules, MODULES_OWNER);
  for (const [name, email] of [
    [nameDecline, emailDecline],
    [nameAccept, emailAccept],
  ] as const) {
    const dialog = await openInvite(modules, name, email);
    const boxes = dialog.getByRole("checkbox");
    await expect(boxes.first()).toBeVisible();
    if ((await boxes.count()) === 1) await expect(boxes.first()).toBeChecked();
    else await boxes.first().check();
    await submitInvite(dialog);
    await expectSent(modules);
  }

  // Nobody is joined silently, and nobody is blocked: the bakery stays open with
  // a notice, and the invitation is answered on /kies-organisatie.
  const invitation = `Uitnodiging van ${MODULES_ORG}`;
  for (const invitee of [decliner, accepter]) {
    await invitee.goto("/start");
    await expect(invitee).toHaveURL(/\/app$/);
    await expect(invitee.getByText(`${invitation} wacht op je antwoord`)).toBeVisible();
    await invitee.getByRole("link", { name: "Bekijk en beantwoord" }).click();
    await expect(invitee).toHaveURL(/\/kies-organisatie$/);
    await expect(
      invitee.getByRole("heading", { name: "Kies je organisatie" }),
    ).toBeVisible();
    await expect(invitee.getByText(invitation)).toBeVisible();
    await expect(invitee.getByText("Als medewerker")).toBeVisible();
  }

  // Decline: back to the bakery, the invitation is gone, and so it is for the owner.
  await decliner.getByRole("button", { name: `${invitation} weigeren` }).click();
  await expect(decliner).toHaveURL(/\/app$/, { timeout: 20_000 });
  await decliner.goto("/kies-organisatie");
  await expect(decliner).toHaveURL(/\/app$/);
  await modules.goto("/manage/team?toon=uitgenodigd");
  await expect(teamRow(modules, emailAccept)).toBeVisible();
  await expect(teamRow(modules, emailDecline)).toHaveCount(0);

  // Accept: now two organizations, and the person chooses between them.
  await accepter.getByRole("button", { name: `${invitation} aanvaarden` }).click();
  await expect(accepter).toHaveURL(/\/kies-organisatie$/, { timeout: 20_000 });
  await expect(accepter.getByText(invitation)).toHaveCount(0);
  await expect(accepter.getByRole("button", { name: BAKERY_ORG })).toBeVisible();
  await accepter.getByRole("button", { name: MODULES_ORG }).click();
  await expect(accepter).toHaveURL(/\/app$/, { timeout: 20_000 });
  await modules.goto("/manage/team?toon=uitgenodigd");
  await expect(teamRow(modules, emailAccept)).toHaveCount(0);

  expect(bakeryErrors).toEqual([]);
  expect(modulesErrors).toEqual([]);
});
