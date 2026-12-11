import { expect, test, type Page } from "@playwright/test";

import {
  button,
  createSite,
  deactivateSite,
  enrolTotp,
  OWNER,
  runTag,
} from "./onboarding-support";
import { collectConsoleErrors } from "./support";

/**
 * Locations (ADR 012): the owner creates a location, renames it and sets it to
 * "niet actief"; an inactive location is gone from the pickers (invitation,
 * staff without a login) and a name that is taken is refused. A location is
 * never deleted, so each run leaves one inactive location behind (the limit is
 * 50 per organization; `supabase db reset` clears it).
 */

/** Whether the invitation form offers the site, checked in its own sheet. */
async function invitePickerOffers(page: Page, siteName: string): Promise<boolean> {
  await page.goto("/manage/team");
  await button(page, "Uitnodigen").click();
  const dialog = page.getByRole("dialog", { name: "Medewerker uitnodigen" });
  await expect(dialog.getByRole("checkbox").first()).toBeVisible();
  const offered = (await dialog.getByRole("checkbox", { name: siteName }).count()) > 0;
  await dialog.getByRole("button", { name: "Annuleer", exact: true }).click();
  await expect(dialog).toBeHidden();
  return offered;
}

test("owner creates, renames and deactivates a location", async ({ page }) => {
  test.setTimeout(180_000);
  const tag = runTag();
  const name = `E2E Locatie ${tag}`;
  const renamed = `E2E Locatie ${tag} hernoemd`;
  const errors = collectConsoleErrors(page);

  await enrolTotp(page, OWNER);

  // 1. Create: the new location is in the list, active.
  await createSite(page, name);
  await expect(
    page.getByRole("button", { name }).filter({ hasText: "Actief" }),
  ).toBeVisible();

  // A name that is taken is refused (the sheet stays open and says why).
  await button(page, "Nieuwe locatie").click();
  const again = page.getByRole("dialog", { name: "Nieuwe locatie" });
  await again.getByLabel("Naam van de locatie").fill(name);
  await again.getByRole("button", { name: "Locatie toevoegen", exact: true }).click();
  await expect(again.getByText("Er is al een locatie met deze naam.")).toBeVisible({
    timeout: 15_000,
  });
  await again.getByRole("button", { name: "Annuleer", exact: true }).click();
  await expect(again).toBeHidden();

  // The invitation form offers it.
  expect(await invitePickerOffers(page, name)).toBe(true);

  // 2. Edit: a new name.
  await page.goto("/manage/meer/locaties");
  await page.getByRole("button", { name }).click();
  const edit = page.getByRole("dialog", { name: "Locatie wijzigen" });
  await edit.getByLabel("Naam van de locatie").fill(renamed);
  await edit.getByRole("button", { name: "Bewaren", exact: true }).click();
  await expect(edit).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: renamed })).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);

  // 3. Deactivate (asks once more): the row says so, and the pickers drop it.
  await deactivateSite(page, renamed);
  await expect(
    page
      .getByRole("button", { name: renamed })
      .filter({ hasText: "Niemand kan hier nu klokken." }),
  ).toBeVisible();
  expect(await invitePickerOffers(page, renamed)).toBe(false);

  await button(page, "Medewerker zonder e-mail toevoegen").click();
  const staff = page.getByRole("dialog", { name: "Medewerker zonder e-mail" });
  await expect(staff.getByRole("checkbox").first()).toBeVisible();
  await expect(staff.getByRole("checkbox", { name: renamed })).toHaveCount(0);
  await staff.getByRole("button", { name: "Annuleer", exact: true }).click();

  // 4. It can be activated again, and is then offered again.
  await page.goto("/manage/meer/locaties");
  await page.getByRole("button", { name: renamed }).click();
  await edit.getByRole("button", { name: "Opnieuw activeren", exact: true }).click();
  await expect(edit).toBeHidden({ timeout: 15_000 });
  expect(await invitePickerOffers(page, renamed)).toBe(true);
  await deactivateSite(page, renamed);

  expect(errors).toEqual([]);
});
