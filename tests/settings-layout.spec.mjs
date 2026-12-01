import { expect, test } from "@playwright/test";

async function settle(locator) {
  await locator.evaluate(async (element) => {
    await document.fonts.ready;
    await Promise.all(element.getAnimations({ subtree: true })
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished.catch(() => {})));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function box(locator) {
  await settle(locator);
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds;
}

function withinViewport(bounds, viewport) {
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
}

function unchangedBounds(before, after) {
  for (const key of ["x", "y", "width", "height"]) expect(Math.abs(after[key] - before[key]), key).toBeLessThanOrEqual(1);
}

test("Settings opens inside the main app and dismisses without closing or moving the transcript", async ({ page, context }) => {
  await page.addInitScript(() => {
    window.appWindowCalls = [];
    window.open = () => { window.appWindowCalls.push("open"); return null; };
    window.close = () => { window.appWindowCalls.push("close"); };
    window.resizeTo = () => { window.appWindowCalls.push("resize"); };
  });
  await page.goto("/");
  await page.evaluate(async () => {
    const { model } = await import("/src/model/TranscriptionModel.ts");
    model.segments = Array.from({ length: 50 }, (_, index) => ({
      id: index + 1, offset: index * 5, text: `Existing transcript passage ${index + 1}. Read this while Settings is open.`,
    }));
    model.changed();
  });
  const transcript = page.locator(".transcript");
  await transcript.evaluate((element) => { element.scrollTop = 300; });
  const scrollTop = await transcript.evaluate((element) => element.scrollTop);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await settings.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect.poll(async () => page.evaluate(async () => (await import("/src/model/TranscriptionModel.ts")).model.settings.appearance)).toBe("dark");
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused();
  await expect(page.locator(".row")).toHaveCount(50);
  expect(await transcript.evaluate((element) => element.scrollTop)).toBeCloseTo(scrollTop, 0);
  await page.keyboard.press("Control+,");
  await expect(settings).toBeVisible();
  await page.keyboard.press("Control+w");
  await expect(settings).toBeHidden();
  expect(context.pages()).toHaveLength(1);
  expect(await page.evaluate(() => window.appWindowCalls)).toEqual([]);
});

test("native Settings entry point does not create a window or resize the application", async ({ page }) => {
  await page.route("**/native-settings-test", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
  await page.addInitScript(() => {
    window.nativeWindowCalls = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (command, args) => { window.nativeWindowCalls.push({ command, args }); return null; },
    };
  });
  await page.goto("/native-settings-test");
  const result = await page.evaluate(async () => {
    const { model } = await import("/src/model/TranscriptionModel.ts");
    model.openSettings();
    const opened = model.showSettings;
    model.closeSettings();
    return { opened, closed: !model.showSettings, calls: window.nativeWindowCalls };
  });
  expect(result.opened).toBe(true);
  expect(result.closed).toBe(true);
  expect(result.calls.filter(({ command }) => /plugin:(window|webview)\|(?:create|set_size|set_position|close|destroy)/.test(command))).toEqual([]);
});

test("Settings keeps menu dismissal separate and stays dismissible when focused recognition controls become disabled", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const modelMenu = settings.locator(".form-row").filter({ hasText: "Whisper model" }).getByRole("button");
  const menu = page.getByRole("menu");
  await modelMenu.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(settings).toBeVisible();
  // Selecting with Enter must not bubble back into the trigger and reopen the menu.
  await modelMenu.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(settings).toBeVisible();
  const cpu = settings.getByRole("radio", { name: "CPU", exact: true });
  const gpu = settings.getByRole("radio", { name: "GPU when available", exact: true });
  await cpu.click();
  await gpu.focus();
  await expect(gpu).toBeFocused();
  await page.evaluate(async () => {
    const { model } = await import("/src/model/TranscriptionModel.ts");
    model.isRunning = true;
    model.changed();
  });
  await expect(gpu).toBeDisabled();
  await expect(cpu).toBeDisabled();
  await page.keyboard.press("Enter");
  expect(await page.evaluate(async () => (await import("/src/model/TranscriptionModel.ts")).model.settings.acceleration)).toBe("cpu");
  // Native disabled fieldsets may move focus to BODY; Escape still belongs to Settings.
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
});

for (const viewport of [{ width: 660, height: 420 }, { width: 960, height: 640 }]) {
  test(`Settings stays bounded and scrollable while options expand at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.evaluate(async () => {
      const { appWindow } = await import("/src/model/appWindow.ts");
      window.settingsResizeCalls = [];
      // Any remaining content-fit resize call would move/resize the native application window.
      appWindow.setHeight = (height) => window.settingsResizeCalls.push(height);
    });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    const initial = await box(settings);
    withinViewport(initial, viewport);
    const heading = settings.getByRole("heading", { name: "Settings", exact: true });
    const initialHeading = await box(heading);
    const expertRow = settings.locator(".form-row").filter({ hasText: "Change transcription parameters" });
    await expertRow.getByRole("switch").click();
    await expect(expertRow.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    unchangedBounds(initial, await box(settings));
    unchangedBounds(initialHeading, await box(heading));
    const checkUpdates = settings.getByRole("button", { name: "Check Now", exact: true });
    await checkUpdates.scrollIntoViewIfNeeded();
    await expect(checkUpdates).toBeInViewport();
    unchangedBounds(initialHeading, await box(heading));
    expect(await settings.evaluate((element) => element.scrollWidth > element.clientWidth + 1)).toBe(false);
    expect(await page.evaluate(() => window.settingsResizeCalls)).toEqual([]);
    await settings.getByRole("button", { name: "Done", exact: true }).click();
    await expect(settings).toBeHidden();
  });

  test(`Local AI frame stays still across tabs, setup and model edits at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "Local AI", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Local AI", exact: true });
    const initial = await box(dialog);
    withinViewport(initial, viewport);
    const heading = dialog.getByRole("heading", { name: "Local AI", exact: true });
    const tabs = dialog.getByRole("tablist", { name: "AI tools", exact: true });
    const headerBox = await box(heading), tabsBox = await box(tabs);
    const setup = dialog.locator("details.ai-setup");
    await expect(setup).toHaveAttribute("open", "");
    await setup.locator("summary").click();
    unchangedBounds(initial, await box(dialog));
    await setup.locator("summary").click();
    const chatModel = dialog.getByLabel("Chat model", { exact: true });
    await chatModel.scrollIntoViewIfNeeded();
    await chatModel.focus();
    const modelFieldBox = await box(chatModel);
    const summaryBox = await box(setup.locator("summary"));
    await chatModel.fill(`local-chat-${"long-model-name-".repeat(18)}`);
    await expect(setup).toHaveAttribute("open", "");
    unchangedBounds(modelFieldBox, await box(chatModel));
    unchangedBounds(summaryBox, await box(setup.locator("summary")));
    unchangedBounds(initial, await box(dialog));
    unchangedBounds(headerBox, await box(heading));
    unchangedBounds(tabsBox, await box(tabs));
    for (const name of ["Ask & search", "Rewrite", "Speakers", "Meeting notes"]) {
      await dialog.getByRole("tab", { name, exact: true }).click();
      unchangedBounds(initial, await box(dialog));
      unchangedBounds(headerBox, await box(heading));
      unchangedBounds(tabsBox, await box(tabs));
      expect(await dialog.evaluate((element) => element.scrollWidth > element.clientWidth + 1)).toBe(false);
    }
    await dialog.getByRole("tab", { name: "Speakers", exact: true }).click();
    const identify = dialog.getByRole("button", { name: "Identify speakers", exact: true });
    await identify.scrollIntoViewIfNeeded();
    await expect(identify).toBeInViewport();
    unchangedBounds(headerBox, await box(heading));
    await dialog.getByRole("button", { name: "Close Local AI", exact: true }).click();
    await expect(dialog).toBeHidden();
  });
}
