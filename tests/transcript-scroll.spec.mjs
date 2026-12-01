import { expect, test } from "@playwright/test";

// Exercise the real view and observable model in browser preview, without speech hardware or a model download.
async function update(page, state) {
  await page.evaluate(async (state) => {
    const { model } = await import("/src/model/TranscriptionModel.ts");
    Object.assign(model, state);
    model.changed();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, state);
}

function segments(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1, offset: i * 4,
    text: `Segment ${i + 1}. This is already transcribed text that remains available while new words arrive.`,
  }));
}

async function position(page) {
  return page.locator(".transcript").evaluate((element) => ({
    top: element.scrollTop,
    remaining: element.scrollHeight - element.clientHeight - element.scrollTop,
  }));
}

async function atBottom(page) {
  await expect.poll(async () => (await position(page)).remaining).toBeLessThanOrEqual(1);
}

async function scrollUp(page, distance = 90) {
  await page.locator(".transcript").hover();
  const before = (await position(page)).top;
  await page.mouse.wheel(0, -distance);
  await expect.poll(async () => (await position(page)).top).toBeLessThan(before - 1);
  await expect(page.getByRole("button", { name: /latest/i })).toBeVisible();
  return (await position(page)).top;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".transcript")).toBeVisible();
  await update(page, { segments: segments(32), partialText: "", isRunning: true, activity: null });
  await atBottom(page);
});

test("follows finalized segments and growing previews while at the end", async ({ page }) => {
  await update(page, { segments: segments(33) });
  await atBottom(page);
  await update(page, { partialText: "Words arriving live. ".repeat(50) });
  await atBottom(page);
  await update(page, { segments: segments(34), partialText: "" });
  await atBottom(page);
});

test("a small upward wheel scroll preserves the reading position during streaming", async ({ page }) => {
  const top = await scrollUp(page, 25);
  for (let i = 1; i <= 8; i++) {
    await update(page, { partialText: "New words arriving live. ".repeat(i * 8) });
    await expect.poll(async () => Math.abs((await position(page)).top - top)).toBeLessThanOrEqual(1);
  }
  await update(page, { segments: segments(35), partialText: "" });
  await expect.poll(async () => Math.abs((await position(page)).top - top)).toBeLessThanOrEqual(1);
});

test("scrolling back in the first long preview is respected before any segment is finalized", async ({ page }) => {
  await update(page, { segments: [], partialText: "The first long unfinished phrase. ".repeat(300) });
  await atBottom(page);
  const top = await scrollUp(page, 150);
  await update(page, { partialText: "The first long unfinished phrase. ".repeat(310) });
  await expect.poll(async () => Math.abs((await position(page)).top - top)).toBeLessThanOrEqual(1);
  await expect(page.getByRole("button", { name: /latest/i })).toBeVisible();
});

test("returning to the bottom or choosing Latest resumes following", async ({ page }) => {
  await scrollUp(page);
  await page.locator(".transcript").evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(page.getByRole("button", { name: /latest/i })).toBeHidden();
  await update(page, { segments: segments(35) });
  await atBottom(page);
  await scrollUp(page);
  await page.getByRole("button", { name: /latest/i }).click();
  await atBottom(page);
  await update(page, { partialText: "A fresh long preview. ".repeat(60) });
  await atBottom(page);
});

test("clearing a preview before its final result does not resume following", async ({ page }) => {
  const text = "The first long unfinished phrase. ".repeat(300);
  await update(page, { segments: [], partialText: text });
  await atBottom(page);
  await scrollUp(page, 150);
  // Native recognition clears the partial before it emits the finalized passage.
  await update(page, { partialText: "" });
  await update(page, { segments: [{ id: 1, offset: 0, text }] });
  await expect(page.getByRole("button", { name: /latest/i })).toBeVisible();
  expect((await position(page)).remaining).toBeGreaterThan(100);
});

test("Latest remains available after recording or an import ends", async ({ page }) => {
  await scrollUp(page);
  await update(page, { isRunning: false, activity: null });
  await expect(page.getByRole("button", { name: /latest/i })).toBeVisible();
  await page.getByRole("button", { name: /latest/i }).click();
  await atBottom(page);
});

test("a new transcript resets following", async ({ page }) => {
  await scrollUp(page);
  await update(page, { isRunning: false, hasUnsavedChanges: false });
  await page.getByRole("button", { name: "New Transcript", exact: true }).click();
  await expect(page.locator(".row")).toHaveCount(0);
  await update(page, { segments: segments(40), isRunning: true });
  await atBottom(page);
});
