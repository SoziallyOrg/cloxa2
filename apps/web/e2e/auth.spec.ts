import { expect, test, type Page } from "@playwright/test";

import { collectConsoleErrors, loginWithEmailCode } from "./support";

/**
 * Employee login with an emailed code, read from the local Mailpit.
 * Needs the local Supabase stack and `pnpm --filter @cloxa/web dev:seed`.
 */
const EMPLOYEE = "jan@demo.test";

/** Logout lives in the account popover, opened from the name in the sidebar. */
async function openAccountMenu(page: Page): Promise<void> {
  const account = page.getByRole("button", { name: "Jan J.", exact: true });
  // Closed popovers are gone, not just out of sight.
  await expect(page.locator("[popover]:not(:popover-open)").first()).toBeHidden();
  await account.click();

  // The popover is anchored to its trigger. The account sits at the bottom of
  // the sidebar, so it flips above the trigger instead of leaving the screen.
  const panel = page.locator("[popover]:popover-open");
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => {
      const [trigger, popup] = [await account.boundingBox(), await panel.boundingBox()];
      const viewport = page.viewportSize()!;
      if (!trigger || !popup) return "not measured";
      if (popup.y < 0 || popup.y + popup.height > viewport.height) return "off screen";
      if (
        popup.y + popup.height > trigger.y + 1 &&
        popup.y < trigger.y + trigger.height
      )
        return "covers the trigger";
      return Math.abs(popup.x - trigger.x) <= 2 ? "anchored" : "not aligned";
    })
    .toBe("anchored");
}

test("employee logs in with an email code, cannot enter /manage, and logs out", async ({
  page,
  isMobile,
}) => {
  const consoleErrors = collectConsoleErrors(page);
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);

  // An employee has no business in /manage and is sent back to /app.
  await page.goto("/manage");
  await expect(page).toHaveURL(/\/app$/);

  // A phone signs out under "Ik"; it has no sidebar.
  if (isMobile) await page.getByRole("link", { name: "Ik", exact: true }).click();
  else await openAccountMenu(page);

  await page.getByRole("button", { name: "Afmelden", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  const cookies = await page.context().cookies();
  expect(cookies.filter((cookie) => /^(sb-|cx_)/.test(cookie.name))).toEqual([]);

  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
  expect(consoleErrors).toEqual([]);
});
