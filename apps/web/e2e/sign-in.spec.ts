import { expect, test } from "@playwright/test";

// These tests never submit a valid email: that would send a real email (and hit the
// built-in email service's 2-per-hour limit). The full code flow is tested by hand.

test("header shows a sign-in link to visitors without a session", async ({ page }) => {
  await page.goto("/");
  const menu = page.getByTestId("account-menu");
  await expect(menu).toHaveAttribute("data-viewer", "none");
  await menu.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  // No "Sign in" link in the header while you're already on the sign-in page.
  await expect(menu.getByRole("link", { name: "Sign in" })).toHaveCount(0);
});

test("sign-in form rejects an invalid email without sending anything", async ({ page }, testInfo) => {
  await page.goto("/sign-in");
  const email = page.getByLabel("Email");
  await expect(email).toBeVisible();

  await email.fill("not-an-email");
  await page.getByRole("button", { name: "Send code" }).click();

  // (Next.js also renders a hidden role="alert" route announcer, so target the form's message.)
  const error = page.locator("#form-error");
  await expect(error).toHaveText("Enter a valid email address");
  await expect(error).toHaveAttribute("role", "alert");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveValue("not-an-email");
  await expect(page.getByLabel("Code")).toHaveCount(0);

  await page.screenshot({ path: testInfo.outputPath("sign-in-error.png"), fullPage: true });
});

test("sign-in never redirects to another site", async ({ page }) => {
  for (const evil of ["//evil.example", "https://evil.example", "/\\evil.example"]) {
    await page.goto(`/sign-in?next=${encodeURIComponent(evil)}`);
    await expect(page.locator('input[name="next"]')).toHaveValue("/");
  }
  await page.goto(`/sign-in?next=${encodeURIComponent("/polls/new")}`);
  await expect(page.locator('input[name="next"]')).toHaveValue("/polls/new");
});
