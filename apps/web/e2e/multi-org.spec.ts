import { expect, test, type Page } from "@playwright/test";

import { BAKERY_ORG, button } from "./onboarding-support";
import {
  collectConsoleErrors,
  loginWithEmailCode,
  resetFactors,
  totp,
} from "./support";

/**
 * Someone who works for two organizations (P22): chooses one, sees its name in
 * the frame, and switches from Instellingen without signing out. The seeded
 * `screens-twee@` login is an employee of the bakery and the owner of a
 * second, fictional organization (so the switch ends at the MFA step once).
 */
const TWO_ORGS = "screens-twee@demo.test";
const SECOND_ORG = "Brasserie Het Groene Pleintje aan de Oude Vismarkt (fictief)";

/** The sidebar only: the side panel is a second "aside" that is always in the page. */
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Zijbalk" });

test("choose an organization, switch from Instellingen, the header follows", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const consoleErrors = collectConsoleErrors(page);
  await resetFactors(TWO_ORGS);
  await loginWithEmailCode(page, TWO_ORGS);

  // Two memberships and no choice yet: the chooser, with the role under each name.
  await expect(page).toHaveURL(/\/kies-organisatie$/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: SECOND_ORG })).toContainText(
    "Eigenaar",
  );
  await page.getByRole("button", { name: BAKERY_ORG }).click();
  await expect(page).toHaveURL(/\/app$/, { timeout: 20_000 });
  await expect(sidebar(page)).toContainText(BAKERY_ORG);

  // Switch from Instellingen: the session carries over, no new login.
  await page.goto("/app/instellingen");
  await page.getByRole("link", { name: "Andere organisatie" }).click();
  await expect(page).toHaveURL(/\/kies-organisatie$/);
  await expect(page.getByRole("button", { name: BAKERY_ORG })).toContainText(
    "Nu gekozen",
  );
  await page.getByRole("button", { name: SECOND_ORG }).click();

  // The second organization is managed: the one-time MFA step comes first.
  await expect(page).toHaveURL(/\/manage\/beveiliging\/instellen$/, {
    timeout: 20_000,
  });
  await button(page, "Start met instellen").click();
  const secret = (await page.getByTestId("totp-secret").innerText()).replace(/\s/g, "");
  await page.getByLabel("Code uit je app").fill(totp(secret));
  await button(page, "Bevestig en ga verder").click();
  await expect(page).toHaveURL(/\/manage$/, { timeout: 20_000 });
  await expect(sidebar(page)).toContainText(SECOND_ORG);

  // And back from Meer, with the same session.
  await page.goto("/manage/meer");
  await page.getByRole("link", { name: "Andere organisatie" }).click();
  await page.getByRole("button", { name: BAKERY_ORG }).click();
  await expect(page).toHaveURL(/\/app$/, { timeout: 20_000 });
  await expect(sidebar(page)).toContainText(BAKERY_ORG);
  await expect(sidebar(page)).not.toContainText(SECOND_ORG);

  expect(consoleErrors).toEqual([]);
});
