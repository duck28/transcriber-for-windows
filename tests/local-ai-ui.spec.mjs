import { expect, test } from "@playwright/test";

const original = [
  { id: 1, offset: 0, text: "We decided to release on Friday." },
  { id: 2, offset: 12, text: "Please send the release checklist." },
];

async function mockOllama(page, { cloud = false, invalidCitations = false } = {}) {
  await page.route("http://127.0.0.1:11434/api/**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const operation = new URL(route.request().url()).pathname.split("/").pop();
    let response;
    if (operation === "tags") response = { models: [{ name: "test-chat", size: 100 }, { name: "remote:cloud", remote_host: "https://ollama.com", size: 0 }] };
    if (operation === "show") response = { model_info: { "general.architecture": "llama" }, ...(cloud ? { remote_host: "https://ollama.com" } : {}) };
    if (operation === "chat") {
      const body = route.request().postDataJSON();
      const sourceIds = [invalidCitations ? "invented-source" : "s1p1"];
      const result = body.format.properties.summary ? {
        summary: [{ text: "Release planned for Friday.", sourceIds }],
        decisions: [{ text: "Release on Friday.", sourceIds }],
        actions: [{ text: "Send the release checklist.", owner: null, due: null, sourceIds: [invalidCitations ? "invented-source" : "s2p1"] }],
      } : body.format.properties.answered ? { text: "The release is planned for Friday.", sourceIds, answered: true }
        : { text: "The release is planned for Friday. Send the checklist." };
      response = { done: true, message: { role: "assistant", content: JSON.stringify(result) } };
    }
    return route.fulfill({ contentType: "application/json", headers, body: JSON.stringify(response ?? {}) });
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async (segments) => {
    const { model } = await import("/src/model/TranscriptionModel.ts");
    model.segments = segments;
    model.isRunning = false;
    model.settings = { ...model.settings, ollamaModel: "test-chat", ollamaEndpoint: "http://127.0.0.1:11434" };
    model.changed();
  }, original);
  await page.getByRole("button", { name: "Local AI", exact: true }).click();
});

test("meeting notes remain editable and available after visiting a transcript reference", async ({ page }) => {
  await mockOllama(page);
  await page.getByRole("button", { name: "Generate notes", exact: true }).click();
  const result = page.getByRole("textbox", { name: "Editable result" });
  await expect(result).toHaveValue(/Release planned for Friday/);
  await expect(result).toHaveValue(/Owner: not stated; Due: not stated/);
  await result.fill("My reviewed notes");
  await page.locator(".ai-sources button").first().click();
  await expect(page.getByRole("dialog", { name: "Local AI", exact: true })).toBeHidden();
  await expect(page.locator("#segment-1")).toBeVisible();
  await page.getByRole("button", { name: "Local AI", exact: true }).click();
  await expect(result).toHaveValue("My reviewed notes");
  expect(await page.evaluate(async () => (await import("/src/model/TranscriptionModel.ts")).model.segments)).toEqual(original);
});

test("Ask and rewrite produce separate drafts without changing recognized text", async ({ page }) => {
  await mockOllama(page);
  await page.getByRole("tab", { name: "Ask & search" }).click();
  await page.getByRole("textbox", { name: "Your question", exact: true }).fill("When is the release?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Editable result" })).toHaveValue(/Friday/);
  await page.getByRole("tab", { name: "Rewrite", exact: true }).click();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("textbox", { name: "Editable result" })).toHaveValue(/Send the checklist/);
  await page.getByRole("combobox", { name: "Task", exact: true }).selectOption("translate");
  await page.getByRole("textbox", { name: "Translate into", exact: true }).fill("German");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("textbox", { name: "Editable result" })).toHaveValue(/Friday/);
  await page.getByRole("tab", { name: "Ask & search" }).click();
  await expect(page.getByRole("textbox", { name: "Editable result" })).toHaveValue("The release is planned for Friday.");
  expect(await page.evaluate(async () => (await import("/src/model/TranscriptionModel.ts")).model.segments)).toEqual(original);
});

test("UI reports cloud aliases and fabricated references without displaying ungrounded notes", async ({ page }) => {
  await mockOllama(page, { cloud: true });
  await page.getByRole("button", { name: "Generate notes", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/cloud model/i);
  await expect(page.getByRole("textbox", { name: "Editable result" })).toHaveCount(0);
  await page.unroute("http://127.0.0.1:11434/api/**");
  await mockOllama(page, { invalidCitations: true });
  await page.getByRole("button", { name: "Generate notes", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/source that is not in the supplied transcript|valid transcript citations/i);
});

test("connection lists only local models and generation waits for transcription", async ({ page }) => {
  await mockOllama(page);
  await page.locator(".ai-setup summary").click();
  await page.getByRole("button", { name: "Check connection & models" }).click();
  await expect(page.getByRole("status")).toHaveText("1 local model available.");
  await expect(page.locator("#local-ai-models option")).toHaveCount(1);
  await page.evaluate(async () => {
    const { model } = await import("/src/model/TranscriptionModel.ts");
    model.isRunning = true;
    model.changed();
  });
  await expect(page.getByRole("button", { name: "Generate notes", exact: true })).toBeDisabled();
});

test("speaker analysis explains local setup in browser preview without changing the transcript", async ({ page }) => {
  await page.getByRole("tab", { name: "Speakers", exact: true }).click();
  await page.getByRole("textbox", { name: "Audio recording", exact: true }).fill("recording.wav");
  await page.getByRole("textbox", { name: "Local speaker models", exact: true }).fill("models");
  await page.getByRole("button", { name: "Identify speakers", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("requires the desktop app");
  expect(await page.evaluate(async () => (await import("/src/model/TranscriptionModel.ts")).model.segments)).toEqual(original);
});
