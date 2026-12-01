import { expect, test } from "@playwright/test";

const options = { endpoint: "http://127.0.0.1:11434", model: "local-chat:latest", embeddingModel: "local-embed:latest" };
const segments = [
  { id: 11, offset: 4, text: "The team agreed to release on Friday. Ana will prepare the checklist." },
  { id: 12, offset: 15, text: "The budget is not yet approved. We must wait for the decision." },
];

async function server(page, respond) {
  const calls = [];
  await page.route("http://127.0.0.1:11434/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
    if (request.method() === "OPTIONS") { await route.fulfill({ status: 204, headers }); return; }
    const body = request.postDataJSON();
    calls.push({ path, body });
    const response = await respond(path, body);
    await route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(response) });
  });
  return calls;
}

test.beforeEach(async ({ page }) => { await page.goto("/"); });

test("local model listing filters cloud aliases and rejects external endpoints", async ({ page }) => {
  const calls = await server(page, () => ({ models: [
    { name: "local-chat:latest", size: 3000000 },
    { name: "alias:latest", size: 500, remote_host: "https://ollama.com" },
    { name: "provider:cloud", size: 500 },
  ] }));
  const result = await page.evaluate(async () => {
    const ai = await import("/src/model/ai.ts");
    const models = await ai.listLocalModels("http://127.0.0.1:11434");
    const rejected = [];
    for (const url of ["https://ollama.com", "http://localhost.evil.test", "http://user@localhost:11434", "http://localhost:11434/api"]) {
      try { await ai.listLocalModels(url); } catch { rejected.push(url); }
    }
    return { models, rejected };
  });
  expect(result.models).toEqual([{ name: "local-chat:latest", size: 3000000 }]);
  expect(result.rejected).toHaveLength(4);
  expect(calls).toHaveLength(1);
});

test("a local cloud alias is rejected before any transcript is transmitted", async ({ page }) => {
  const calls = await server(page, (path) => path === "/api/show"
    ? { model_info: { "general.architecture": "llama" }, remote_model: "cloud-chat", remote_host: "https://ollama.com" }
    : { message: { content: "{}" } });
  const error = await page.evaluate(async ({ options, segments }) => {
    const ai = await import("/src/model/ai.ts");
    try { await ai.generateMeetingNotes(options, segments); return "accepted"; } catch (e) { return e.message; }
  }, { options, segments });
  expect(error).toContain("cloud");
  expect(calls.map((call) => call.path)).toEqual(["/api/show"]);
  expect(JSON.stringify(calls)).not.toContain("checklist");
});

test("meeting notes preserve exact source links and unknown action ownership", async ({ page }) => {
  await server(page, (path) => path === "/api/show" ? { model_info: { "general.architecture": "llama" } } : {
    message: { content: JSON.stringify({
      summary: [{ text: "The release is planned for Friday.", sourceIds: ["s1p1"] }],
      decisions: [{ text: "Release on Friday.", sourceIds: ["s1p1"] }],
      actions: [{ text: "Wait for budget approval.", sourceIds: ["s2p1"], owner: null, due: null }],
    }) }, done: true,
  });
  const notes = await page.evaluate(async ({ options, segments }) => {
    const ai = await import("/src/model/ai.ts");
    return ai.generateMeetingNotes(options, segments);
  }, { options, segments });
  expect(notes.summary[0].sources).toEqual([{ segmentId: "11", offset: 4, text: segments[0].text }]);
  expect(notes.actions[0]).toMatchObject({ owner: null, due: null, sources: [{ segmentId: "12", offset: 15 }] });
});

test("invented citations are rejected even when mixed with a valid source", async ({ page }) => {
  await server(page, (path) => path === "/api/show" ? { model_info: { "general.architecture": "llama" } } : {
    message: { content: JSON.stringify({ text: "Claim", answered: true, sourceIds: ["s1p1", "invented"] }) },
  });
  const error = await page.evaluate(async ({ options, segments }) => {
    const ai = await import("/src/model/ai.ts");
    try { await ai.askTranscript(options, segments, "When is the release?"); return "accepted"; } catch (e) { return e.message; }
  }, { options, segments });
  expect(error).toContain("source that is not in the supplied transcript");
});

test("action owners and deadlines require explicit evidence in their own cited sources", async ({ page }) => {
  await server(page, (path) => path === "/api/show" ? { model_info: { "general.architecture": "llama" } } : {
    message: { content: JSON.stringify({
      summary: [{ text: "The release checklist is being prepared.", sourceIds: ["s1p1"] }], decisions: [],
      actions: [
        { text: "Prepare the checklist.", sourceIds: ["s1p1"], owner: "A\u0301NA", due: "friday" },
        { text: "Wait for budget approval.", sourceIds: ["s2p1"], owner: "Mallory", due: "2026-12-11" },
        { text: "Follow up on budget approval.", sourceIds: ["s2p1"], owner: "Ána", due: "Friday" },
      ],
    }) },
  });
  const notes = await page.evaluate(async ({ options }) => {
    const ai = await import("/src/model/ai.ts");
    return ai.generateMeetingNotes(options, [
      { id: 11, offset: 4, text: "Ána will prepare the checklist on Friday." },
      { id: 12, offset: 15, text: "We must wait for budget approval." },
    ]);
  }, { options });
  expect(notes.actions[0]).toMatchObject({ owner: "A\u0301NA", due: "friday" });
  expect(notes.actions[1]).toMatchObject({ owner: null, due: null, sources: [{ segmentId: "12" }] });
  // Names and deadlines elsewhere in the transcript do not support this action's metadata.
  expect(notes.actions[2]).toMatchObject({ owner: null, due: null, sources: [{ segmentId: "12" }] });
});

test("unanswerable questions produce no unsupported model narrative", async ({ page }) => {
  await server(page, (path) => path === "/api/show" ? { model_info: { "general.architecture": "llama" } } : {
    message: { content: JSON.stringify({ text: "An unsupported guess", answered: false, sourceIds: [] }) },
  });
  const answer = await page.evaluate(async ({ options, segments }) => {
    const ai = await import("/src/model/ai.ts");
    return ai.askTranscript(options, segments, "What did we decide about the office address?");
  }, { options, segments });
  expect(answer.sources).toEqual([]);
  expect(answer.text).not.toContain("guess");
  expect(answer.text).toContain("do not establish an answer");
});

test("long transcript questions retrieve relevant segments through embeddings", async ({ page }) => {
  const calls = await server(page, (path, body) => {
    if (path === "/api/show") return { model_info: { "general.architecture": "llama" } };
    if (path === "/api/embed") return { embeddings: body.input.map((input) => input.includes("budget") ? [1, 0] : [0, 1]) };
    const sourceData = JSON.parse(body.messages[1].content.split("Transcript source data:\n")[1]);
    const source = sourceData.find((source) => source.text.includes("budget"));
    return { message: { content: JSON.stringify({ text: "The budget was approved.", answered: true, sourceIds: [source.sourceId] }) } };
  });
  const answer = await page.evaluate(async ({ options }) => {
    const ai = await import("/src/model/ai.ts");
    const segments = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, offset: i * 10,
      text: i === 20 ? "The budget was approved unanimously." : `Unrelated transcript segment ${i}. `.repeat(45) }));
    return ai.askTranscript(options, segments, "Was the budget approved?");
  }, { options });
  expect(answer.sources[0].segmentId).toBe("21");
  expect(calls.some((call) => call.path === "/api/embed")).toBe(true);
  const embedCalls = calls.filter((call) => call.path === "/api/embed");
  expect(embedCalls[0].body.keep_alive).toBe("2m");
  expect(embedCalls.at(-1).body.keep_alive).toBe("0");
});

test("rewrites process bounded chunks and leave recognition text untouched", async ({ page }) => {
  let part = 0;
  const calls = await server(page, (path) => path === "/api/show" ? { model_info: { "general.architecture": "llama" } } : {
    message: { content: JSON.stringify({ text: `Translated part ${++part}` }) },
  });
  const result = await page.evaluate(async ({ options }) => {
    const ai = await import("/src/model/ai.ts");
    const segments = [{ id: 1, offset: 0, text: "Original recognition text. ".repeat(650) }];
    const before = JSON.stringify(segments);
    const draft = await ai.transformTranscript(options, segments, "translate", "German");
    return { draft, unchanged: before === JSON.stringify(segments) };
  }, { options });
  expect(result.unchanged).toBe(true);
  expect(result.draft).toContain("Translated part 1\n\nTranslated part 2");
  expect(calls.filter((call) => call.path === "/api/chat").length).toBeGreaterThan(1);
});

test("cancelling an inference aborts the in-flight local HTTP request", async ({ page }) => {
  await server(page, async (path) => {
    if (path === "/api/show") return { model_info: { "general.architecture": "llama" } };
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return { message: { content: "{}" } };
  });
  const result = await page.evaluate(async ({ options, segments }) => {
    const ai = await import("/src/model/ai.ts");
    const controller = new AbortController();
    const pending = ai.askTranscript(options, segments, "What is the decision?", controller.signal);
    setTimeout(() => controller.abort(), 50);
    try { await pending; return "accepted"; } catch (e) { return e.name; }
  }, { options, segments });
  expect(result).toBe("AbortError");
});

test("saved-library search preserves original timestamps and uses the cancellable native contract", async ({ page }) => {
  // A blank page exercises the native client branch without constructing native application windows.
  await page.route("**/ai-native-test", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
  await page.addInitScript(() => {
    window.aiCalls = [];
    window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      window.aiCalls.push({ command, args });
      if (command === "ai_library_documents") return [
        { path: "C:\\Transcripts\\Council.txt", title: "Council", modified: 123, text: "Council\nSource: meeting.wav\n\n[10:30:00] The budget was approved.\n[10:31:05] A separate topic." },
        { path: "C:\\Transcripts\\notes.txt", title: "Notes", modified: 124, text: "# Notes\n- An uncited derived draft." },
      ];
      if (command !== "ai_request") throw new Error(`Unexpected command: ${command}`);
      const request = args.request;
      if (request.operation === "embed") return { embeddings: request.input.map((input) => input.includes("budget") ? [1, 0] : [0, 1]) };
      const sourceData = JSON.parse(request.messages[1].content.split("Transcript source data:\n")[1]);
      return { message: { content: JSON.stringify({ text: "The budget was approved.", answered: true, sourceIds: [sourceData[0].sourceId] }) } };
    } };
  });
  await page.goto("/ai-native-test");
  const result = await page.evaluate(async ({ options }) => {
    const ai = await import("/src/model/ai.ts");
    const answer = await ai.askLibrary(options, "C:\\Transcripts", "Was the budget approved?");
    return { answer, calls: window.aiCalls };
  }, { options });
  expect(result.answer.sources[0]).toMatchObject({ title: "Council", path: "C:\\Transcripts\\Council.txt", timestamp: "10:30:00", text: "The budget was approved." });
  const indexing = result.calls.find((call) => call.command === "ai_request" && call.args.request.operation === "embed");
  expect(indexing.args.request.input).toHaveLength(2);
  expect(indexing.args.request.requestId).toBeTruthy();
  expect(result.calls[0]).toEqual({ command: "ai_library_documents", args: { folder: "C:\\Transcripts" } });
});
