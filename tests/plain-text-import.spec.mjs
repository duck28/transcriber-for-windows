import { expect, test } from "@playwright/test";

test("single-click opens saved texts and switches the Local AI source", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("showsSidebar", "true"));
  await page.goto("/");
  const interview = page.getByRole("treeitem", { name: /Interview\.txt/ });
  await interview.click();
  const transcript = page.getByRole("region", { name: "Transcript" }).or(page.locator(".transcript"));
  await expect(transcript).toContainText("Clara will review the interview transcript.");
  await expect(transcript.locator("time").first()).toHaveText("00:01");

  await page.getByRole("treeitem", { name: /Transcript 2026-10-30.*\.txt/ }).click();
  await expect(transcript).toContainText("Grüezi mitenand");
  await expect(transcript).not.toContainText("Clara");
  await interview.click();
  await expect(transcript).toContainText("The review is due Friday.");

  await page.getByRole("button", { name: "Local AI" }).click();
  await expect(page.getByRole("dialog")).toContainText("Local AI");
  await expect(page.getByRole("button", { name: "Generate notes" })).toBeVisible();
});
