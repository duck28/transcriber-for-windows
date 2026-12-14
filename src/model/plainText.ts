export const TEXT_EXTENSIONS = ["txt", "text", "md", "markdown"];
export const isTextTranscript = (path: string) => TEXT_EXTENSIONS.includes(/\.([^.\\/]*)$/.exec(path)?.[1].toLowerCase() ?? "");

export interface TextSegment { id: number; offset: number; text: string; importedTimestamp?: string }

export function parseTranscript(contents: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lines: string[] = [];
  let timestamp: string | undefined;
  let offset = 0;
  const flush = () => {
    const text = lines.join("\n").trimEnd();
    if (text) segments.push({ id: segments.length + 1, offset, text, importedTimestamp: timestamp });
    lines = [];
    timestamp = undefined;
    offset = 0;
  };
  for (const raw of contents.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    const timed = /^(?:\[((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]|((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?))\s+(.+)$/.exec(line);
    if (timed) {
      flush();
      timestamp = timed[1] ?? timed[2];
      offset = timestamp.replace(",", ".").split(":").reduce((value, part) => value * 60 + Number(part), 0);
      lines.push(timed[3]);
    } else if (line) lines.push(raw);
    else flush();
  }
  flush();
  if (!segments.length) throw new Error("This transcript contains no text.");
  return segments;
}
