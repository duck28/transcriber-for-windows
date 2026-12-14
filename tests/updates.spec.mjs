import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const { version: currentVersion } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
const nextVersion = currentVersion.replace(/\d+$/, (patch) => String(Number(patch) + 1));

const releasesAPI = "https://api.github.com/repos/duck28/transcriber-for-windows/releases/latest";
const release = (tag = "v1.4.0") => ({ tag_name: tag, draft: false, prerelease: false,
  published_at: "2026-12-01T09:00:00Z", html_url: "https://example.com/untrusted-metadata",
  assets: [{ name: "Transcriber_1.4.0_x64_cpu-setup.exe" }, { name: "Transcriber_1.4.0_x64_gpu-setup.exe" }] });

test("compares semantic versions and ignores drafts and prereleases", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { releaseResult } = await import("/src/model/updater.ts");
    return [
      releaseResult({ tag_name: "v1.10.0" }, "1.9.9").updateAvailable,
      releaseResult({ tag_name: "v1.3.0" }, "1.3.0-rc.1").updateAvailable,
      releaseResult({ tag_name: "v1.3.0+build.2" }, "1.3.0+build.1").updateAvailable,
      releaseResult({ tag_name: "v1.99.0" }, "2.0.0").updateAvailable,
      releaseResult({ tag_name: "v2.0.0", draft: true }).releaseFound,
      releaseResult({ tag_name: "v2.0.0", prerelease: true }).releaseFound,
      releaseResult({ tag_name: "v2.0.0-rc.1" }).releaseFound,
    ];
  });
  expect(result).toEqual([true, true, false, false, false, false, false]);
});

test("rejects malformed versions and constructs the correct trusted CPU/GPU release page", async ({ page }) => {
  await page.goto("/");
  const results = await page.evaluate(async () => {
    const { releaseResult } = await import("/src/model/updater.ts");
    const invalid = ["1.3", "01.3.0", "1.3.0.0", "v1.3.0/path", "v1.3.0-01", "https://example.com"];
    return {
      rejected: invalid.map((tag_name) => { try { releaseResult({ tag_name }); return false; } catch { return true; } }),
      url: releaseResult({ tag_name: "v1.4.0", html_url: "https://example.com/untrusted" }).releaseUrl,
    };
  });
  expect(results.rejected).toEqual(Array(6).fill(true));
  expect(results.url).toBe("https://github.com/duck28/transcriber-for-windows/releases/tag/v1.4.0");
});

test("manual check shows the update and opens its release page", async ({ page, context }) => {
  await page.route(releasesAPI, (route) => route.fulfill({ json: release(`v${nextVersion}`) }));
  await context.route(`https://github.com/duck28/transcriber-for-windows/releases/tag/v${nextVersion}`,
    (route) => route.fulfill({ body: "CPU and GPU installers", contentType: "text/html" }));
  await page.goto("/#settings");
  const updates = page.getByRole("region", { name: "Updates", exact: true });
  await updates.getByRole("button", { name: "Check Now", exact: true }).click();
  await expect(updates.getByRole("status")).toHaveText(`Transcriber ${nextVersion} is available.`);
  const newPage = context.waitForEvent("page");
  await updates.getByRole("button", { name: "View Update", exact: true }).click();
  const opened = await newPage;
  await expect(opened).toHaveURL(`https://github.com/duck28/transcriber-for-windows/releases/tag/v${nextVersion}`);
});

test("manual checks distinguish up-to-date, no releases and network errors", async ({ page }) => {
  let status = 200;
  let payload = release("v1.3.0");
  await page.route(releasesAPI, (route) => route.fulfill({ status, json: payload }));
  await page.goto("/#settings");
  const updates = page.getByRole("region", { name: "Updates", exact: true });
  const check = updates.getByRole("button", { name: "Check Now", exact: true });
  await check.click();
  await expect(updates.getByRole("status")).toHaveText(`You're up to date (version ${currentVersion}).`);
  status = 404;
  await check.click();
  await expect(updates.getByRole("status")).toHaveText("No published stable release is available yet.");
  status = 429;
  await check.click();
  await expect(updates.getByRole("status")).toContainText("GitHub is limiting update checks");
  status = 200;
  payload = { ...release(), prerelease: true };
  await check.click();
  await expect(updates.getByRole("status")).toHaveText("No published stable release is available yet.");
  await expect(updates.getByRole("button", { name: "View Update", exact: true })).toBeHidden();
});

test("automatic startup preference persists across launches", async ({ page }) => {
  await page.goto("/#settings");
  const toggle = page.getByRole("switch", { name: "Check automatically on startup", exact: true });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
});
