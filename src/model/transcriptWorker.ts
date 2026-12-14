import { parseTranscript } from "./plainText";

self.onmessage = (event: MessageEvent<string>) => {
  try {
    self.postMessage({ segments: parseTranscript(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
