import { expect, test } from "@playwright/test";

// Voting itself isn't automated here: each run would create real guest accounts and votes in
// the live database. The voting rules are covered by packages/db-tests; voting is tested by hand.

test("home page shows a poll to vote on, or says there are none", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page).toHaveTitle("ThisOrThis");

  // Loading finishes one way or the other (never stuck).
  const voter = page.getByTestId("poll-voter");
  const empty = page.getByTestId("no-polls");
  await expect(voter.or(empty)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("poll-loading")).toHaveCount(0);

  if (await voter.isVisible()) {
    const options = page.getByTestId("vote-option");
    expect(await options.count()).toBeGreaterThanOrEqual(2);
    await expect(options.first()).toHaveAccessibleName(/^Vote for /);
    await expect(page.getByRole("button", { name: "Skip" })).toBeVisible();
    // First-time visitors are told how it works.
    await expect(page.getByTestId("first-visit")).toBeVisible();
    // Phones and computers both show every option without scrolling.
    const viewport = page.viewportSize()!;
    for (const box of await Promise.all((await options.all()).map((o) => o.boundingBox()))) {
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    }
    // Results stay hidden until you vote.
    await expect(page.getByTestId("option-result")).toHaveCount(0);
    await expect(page.getByTestId("results-total")).toHaveCount(0);
  } else {
    await expect(empty.getByRole("link", { name: "New poll" })).toBeVisible();
  }

  // Looking doesn't create a guest account: visitors only get one when they vote.
  await expect(page.getByTestId("account-menu")).toHaveAttribute("data-viewer", "none");

  await page.screenshot({ path: testInfo.outputPath("home.png"), fullPage: true });
});
