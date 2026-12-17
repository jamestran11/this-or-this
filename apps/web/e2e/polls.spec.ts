import { expect, test } from "@playwright/test";

// Creating a poll needs a full account, which needs an emailed code, so that flow is tested by
// hand. The rules behind it are covered by packages/db-tests, and image shrinking by
// src/lib/images/prepare-image.browser.test.ts.

test("visitors who open /polls/new are sent to sign in first, then back", async ({ page }) => {
  await page.goto("/polls/new");
  await expect(page).toHaveURL((url) => url.pathname === "/sign-in" && url.searchParams.get("next") === "/polls/new");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator('input[name="next"]')).toHaveValue("/polls/new");
});

test("a poll link that doesn't exist shows not found", async ({ page }, testInfo) => {
  for (const id of ["not-a-poll", "00000000-0000-4000-8000-000000000000"]) {
    await page.goto(`/polls/${id}`);
    await expect(page.getByText(/could not be found/i)).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Vote on polls" })).toHaveAttribute("href", "/");
  await page.screenshot({ path: testInfo.outputPath("not-found.png"), fullPage: true });
});

test("an unknown URL shows the same not-found page", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByText(/could not be found/i)).toBeVisible();
});

test("the moderators' review page looks like any missing page to everyone else", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByText(/could not be found/i)).toBeVisible();
  await expect(page.getByTestId("review-queue")).toHaveCount(0);
});

test("visitors who open My polls are sent to sign in first", async ({ page }) => {
  await page.goto("/polls/mine");
  await expect(page).toHaveURL((url) => url.pathname === "/sign-in" && url.searchParams.get("next") === "/polls/mine");
});