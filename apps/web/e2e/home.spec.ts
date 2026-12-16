import { expect, test } from "@playwright/test";

test("home page renders and reports backend status", async ({ page }, testInfo) => {
  await page.goto("/");

  await expect(page).toHaveTitle("ThisOrThis");
  await expect(page.getByRole("heading", { name: "ThisOrThis" })).toBeVisible();

  // The status check finishes one way or the other (never stuck on "checking").
  const status = page.getByTestId("supabase-status");
  await expect(status).not.toHaveAttribute("data-state", "checking", { timeout: 10_000 });

  // With real credentials (local runs), the app must actually reach Supabase.
  if (process.env.E2E_EXPECT_SUPABASE === "1") {
    await expect(status).toHaveAttribute("data-state", "ok");
  }

  await page.screenshot({ path: testInfo.outputPath("home.png"), fullPage: true });
});
