import { expect, test } from "@playwright/test";

test("home page renders and reports backend status", async ({ page }, testInfo) => {
  await page.goto("/");

  await expect(page).toHaveTitle("ThisOrThis");
  await expect(page.getByRole("heading", { name: "ThisOrThis" })).toBeVisible();

  // The status check finishes one way or the other (never stuck loading).
  // The loading placeholder has its own test id: while the page streams in, the placeholder
  // and the final status can briefly both be in the DOM.
  const status = page.getByTestId("supabase-status");
  await expect(status).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("supabase-status-loading")).toHaveCount(0);
  await expect(status).toHaveAttribute("data-state", /^(ok|error)$/);

  // With real credentials (local runs), the app must actually reach Supabase.
  if (process.env.E2E_EXPECT_SUPABASE === "1") {
    await expect(status).toHaveAttribute("data-state", "ok");
  }

  await page.screenshot({ path: testInfo.outputPath("home.png"), fullPage: true });
});
