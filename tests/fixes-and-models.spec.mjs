import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("subtitles builder and SRT/WebVTT/FCPXML writers format cues accurately", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const subtitles = await import("/src/model/subtitles.ts");
    const words = [
      { text: "Hello", start: 0.0, end: 0.4 },
      { text: "world.", start: 0.45, end: 0.9 },
      { text: "Second", start: 2.0, end: 2.4 },
      { text: "sentence.", start: 2.45, end: 2.9 },
    ];
    const cues = subtitles.buildCues(words, "standard");
    return {
      cues,
      srt: subtitles.srt(cues),
      vtt: subtitles.webVTT(cues),
      fcpxml: subtitles.finalCutPro(
        cues,
        { path: "C:\\Audio\\voice.wav", duration: 4, channels: 2, sampleRate: 48000 },
        "Demo",
        "en",
        "30",
      ),
    };
  });
  expect(result.cues).toHaveLength(2);
  expect(result.cues[0].lines.join(" ")).toBe("Hello world.");
  expect(result.srt).toContain("00:00:00,000 -->");
  expect(result.vtt.startsWith("WEBVTT\n\n")).toBe(true);
  expect(result.fcpxml).toContain("<fcpxml version=\"1.10\">");
});

test("plainText parseTranscript handles timestamps, CRLF, BOM, and rejects empty text", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const plainText = await import("/src/model/plainText.ts");
    const segments = plainText.parseTranscript("\uFEFF[00:01] First line\r\n[01:02:03.5] Second line\r\ncontinued");
    let rejectedEmpty = false;
    try { plainText.parseTranscript("  \r\n\t "); } catch { rejectedEmpty = true; }
    return { segments, rejectedEmpty };
  });
  expect(result.segments).toHaveLength(2);
  expect(result.segments[0]).toMatchObject({ importedTimestamp: "00:01", offset: 1, text: "First line" });
  expect(result.segments[1]).toMatchObject({ importedTimestamp: "01:02:03.5", text: "Second line\ncontinued" });
  expect(result.rejectedEmpty).toBe(true);
});

test("multi-batch AI transform keeps Ollama warm between batches and unloads on the final batch", async ({ page }) => {
  const chatKeepAlives = [];
  await page.route("http://127.0.0.1:11434/api/**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON();
    if (path === "/api/show") return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify({ model_info: { "general.architecture": "llama" } }) });
    if (path === "/api/chat") {
      chatKeepAlives.push(body.keep_alive);
      return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify({ done: true, message: { content: JSON.stringify({ text: "Cleaned part." }) } }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", headers, body: "{}" });
  });

  await page.evaluate(async () => {
    const ai = await import("/src/model/ai.ts");
    const segments = [{ id: 1, offset: 0, text: "Long transcript segment. ".repeat(650) }];
    await ai.transformTranscript(
      { endpoint: "http://127.0.0.1:11434", model: "local-chat:latest", embeddingModel: "" },
      segments,
      "cleanup",
      "English",
    );
  });

  expect(chatKeepAlives.length).toBeGreaterThan(1);
  expect(chatKeepAlives.slice(0, -1).every((v) => v === "2m")).toBe(true);
  expect(chatKeepAlives.at(-1)).toBe("0");
});

test("textarea allows native context menu and statusText prefers savedPath over opened text", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    textarea.dispatchEvent(event);
    const textareaAllowed = !event.defaultPrevented;
    textarea.remove();

    const { model } = await import("/src/model/TranscriptionModel.ts");
    model.segments = [{ id: 1, offset: 0, text: "Hello" }];
    model.source = { kind: "text", path: "C:\\Transcripts\\original.txt" };
    model.savedPath = "C:\\Transcripts\\copy.txt";
    model.hasUnsavedChanges = false;
    model.changed();
    return { textareaAllowed, statusText: model.statusText };
  });
  expect(result.textareaAllowed).toBe(true);
  expect(result.statusText).toContain("Saved to copy.txt");
});
