import { expect, test } from "@playwright/test";

import {
  addStaff,
  deactivateSite,
  enrolTotp,
  ensureSite,
  offboard,
  openEmployee,
  OWNER,
  runTag,
  SITE_NORTH,
  SITE_SOUTH,
  teamRow,
} from "./onboarding-support";
import { collectConsoleErrors } from "./support";

/**
 * Employee edit (ADR 012) and the statute change (ADR 013): the owner renames a
 * person, changes the code and moves them from one site to another, then
 * changes the statute. Both changes show on the person's page and in the team
 * list, and the activity log has a row for each. The person is made for this
 * run (no login) on two fixed e2e sites.
 */
test("owner edits a person's name, code, sites and statute; the log shows both", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const tag = runTag();
  const before = `Eva Voorheen ${tag}`;
  const after = `Eva Nadien ${tag}`;
  const newCode = `N-${tag}`;
  const errors = collectConsoleErrors(page);

  await enrolTotp(page, OWNER);
  await ensureSite(page, SITE_NORTH);
  await ensureSite(page, SITE_SOUTH);
  await addStaff(page, {
    name: before,
    code: `V-${tag}`,
    siteNames: [SITE_NORTH],
    statute: "Bediende",
  });

  // 1. "Gegevens" > "Wijzigen": name, code, and the site moves from north to south.
  await openEmployee(page, before);
  await page.getByRole("button", { name: /^Gegevens/ }).click();
  const edit = page.getByRole("dialog", { name: "Gegevens wijzigen" });
  await expect(edit.getByRole("checkbox", { name: SITE_NORTH })).toBeChecked();
  await edit.getByLabel("Naam", { exact: true }).fill(after);
  await edit.getByLabel(/^Code/).fill(newCode);
  await edit.getByRole("checkbox", { name: SITE_NORTH }).uncheck();
  await edit.getByRole("checkbox", { name: SITE_SOUTH }).check();
  await edit.getByRole("button", { name: "Bewaren", exact: true }).click();
  await expect(edit).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(after, {
    timeout: 15_000,
  });

  // 2. "Statuut" > "Wijzigen": bediende to arbeider, after the warning, in a form
  // that opens right under the row (no panel).
  await page.getByRole("button", { name: /^Statuut/ }).click();
  const statute = page.locator("form").filter({
    has: page.getByRole("heading", { name: "Statuut wijzigen" }),
  });
  await expect(statute).toContainText("De wijziging geldt voor het hele dossier");
  await statute
    .getByLabel("Statuut", { exact: true })
    .selectOption({ label: "Arbeider" });
  await statute.getByRole("button", { name: "Ja, wijzig het statuut" }).click();
  await expect(statute).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^Statuut/ })).toContainText(
    "Arbeider",
  );

  // 3. The team list shows the new name, site and statute; the code finds the person.
  await page.goto("/manage/team");
  await expect(teamRow(page, after)).toContainText(SITE_SOUTH);
  await expect(teamRow(page, after)).not.toContainText(SITE_NORTH);
  await expect(teamRow(page, after)).toContainText("Arbeider");
  await expect(page.getByRole("link", { name: before, exact: true })).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Zoek in je team" }).fill(newCode);
  await expect(teamRow(page, after)).toBeVisible();

  // 4. The owner finds both changes in the activity log, newest first.
  await page.goto("/manage/meer/audit");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Activiteitenlog");
  await expect(page.getByRole("row").nth(1)).toContainText(
    "Statuut van een medewerker gewijzigd",
  );
  await expect(page.getByRole("row").nth(2)).toContainText(
    "Gegevens van een medewerker aangepast",
  );

  // Tidy up.
  await offboard(page, after);
  await deactivateSite(page, SITE_NORTH);
  await deactivateSite(page, SITE_SOUTH);

  expect(errors).toEqual([]);
});
