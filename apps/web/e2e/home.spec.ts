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

// Sending a report isn't automated (it would write to the live database); the rules are covered
// by packages/db-tests. This checks the form opens, asks for a reason, and closes again.
test("report form asks for a reason and can be cancelled", async ({ page }, testInfo) => {
  await page.goto("/");
  const voter = page.getByTestId("poll-voter");
  await expect(voter.or(page.getByTestId("no-polls"))).toBeVisible({ timeout: 10_000 });
  test.skip(!(await voter.isVisible()), "No polls to report right now");

  // The poll's menu offers reporting and hiding the person's polls (hiding isn't clicked here:
  // it would write to the live database).
  await page.getByRole("button", { name: "More options for this poll" }).click();
  await expect(page.getByRole("menuitem", { name: "Hide polls from this person" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("poll-menu.png") });
  await page.getByRole("menuitem", { name: "Report poll" }).click();
  const panel = page.getByTestId("report-panel");
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("vote-option")).toHaveCount(0);
  await expect(panel.getByRole("radio")).toHaveCount(5);
  await page.screenshot({ path: testInfo.outputPath("report-form.png"), fullPage: true });

  // No reason picked: the form says so instead of sending.
  await panel.getByRole("button", { name: "Send report" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Pick a reason.");
  await panel.getByRole("radio", { name: "Spam or scam" }).check();
  await expect(panel.getByRole("radio", { name: "Spam or scam" })).toBeChecked();

  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel).toHaveCount(0);
  expect(await page.getByTestId("vote-option").count()).toBeGreaterThanOrEqual(2);
  // Opening the form didn't create a guest account.
  await expect(page.getByTestId("account-menu")).toHaveAttribute("data-viewer", "none");
});
