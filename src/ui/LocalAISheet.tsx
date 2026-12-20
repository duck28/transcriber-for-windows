import { Copy, FileDown, LoaderCircle, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  askLibrary, askTranscript, generateMeetingNotes, listLocalModels, transformTranscript,
  type AISource, type AISegment, type LocalModel,
} from "../model/ai";
import { backend, isTauri } from "../model/backend";
import { TranscriptionModel, useModel } from "../model/TranscriptionModel";

type Tab = "notes" | "ask" | "rewrite" | "speakers";
interface SpeakerTurn { start: number; end: number; speaker: string }
const clock = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

/** AI always produces a separate, editable document; recognition text stays intact. */
export function LocalAISheet({ open, onClose, onSource }: { open: boolean; onClose: () => void; onSource: (source: AISource) => void }) {
  const model = useModel();
  const settings = model.settings;
  const [tab, setTab] = useState<Tab>("notes");
  const [models, setModels] = useState<LocalModel[]>([]);
  const [question, setQuestion] = useState("");
  const [library, setLibrary] = useState(false);
  const [rewriteMode, setRewriteMode] = useState<"cleanup" | "translate">("cleanup");
  const [draft, setDraft] = useState("");
  const [sources, setSources] = useState<AISource[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const hasOpened = useRef(false);
  const defaultAudioPath = () => {
    if (model.source.kind === "file" || model.source.kind === "narration") return model.source.path;
    if (model.source.kind === "live" && model.lastRecordedAudioPath) return model.lastRecordedAudioPath;
    return "";
  };
  const [audioPath, setAudioPath] = useState(defaultAudioPath);
  const [turns, setTurns] = useState<SpeakerTurn[]>([]);
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>({});
  const speakersEditedManually = useRef(false);
  const documents = useRef<Partial<Record<Tab, { draft: string; sources: AISource[] }>>>({});
  const controller = useRef<AbortController | null>(null);
  const speakerRequest = useRef<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const options = { endpoint: settings.ollamaEndpoint, model: settings.ollamaModel, embeddingModel: settings.ollamaEmbeddingModel };
  const segments = model.segments;
  const ready = model.isIdle && !busy;

  const cancel = () => {
    controller.current?.abort();
    const requestId = speakerRequest.current;
    if (requestId && isTauri) void import("@tauri-apps/api/core").then(({ invoke }) => invoke("cancel_diarization", { requestId })).catch(() => {});
  };

  useLayoutEffect(() => {
    if (open && !hasOpened.current) {
      hasOpened.current = true;
      setConnectionOpen(!model.settings.ollamaModel);
    }
  }, [open]);

  useEffect(() => {
    if (open) dialog.current?.focus();
  }, [open]);

  useEffect(() => {
    return () => { cancel(); };
  }, []);

  useEffect(() => {
    cancel();
    documents.current = {};
    setDraft(""); setSources([]); setTurns([]); setSpeakerNames({}); setError("");
    speakersEditedManually.current = false;
    setAudioPath(defaultAudioPath());
  }, [model.transcriptID]);

  useEffect(() => {
    if (open && !audioPath) {
      const candidate = defaultAudioPath();
      if (candidate) setAudioPath(candidate);
    }
  }, [open, model.lastRecordedAudioPath]);

  const run = async (task: (signal: AbortSignal) => Promise<void>) => {
    const active = new AbortController();
    controller.current = active;
    setBusy(true); setError(""); setMessage("");
    try { await task(active.signal); }
    catch (reason) {
      if (!active.signal.aborted) setError(String(reason instanceof Error ? reason.message : reason));
    } finally {
      if (controller.current === active) { controller.current = null; setBusy(false); }
    }
  };

  const connect = () => void run(async (signal) => {
    const available = await listLocalModels(settings.ollamaEndpoint, signal);
    setModels(available);
    setMessage(available.length ? `${available.length} local model${available.length === 1 ? "" : "s"} available.` : "Ollama is running. Download a chat model in Ollama, then refresh.");
  });

  const generate = () => void run(async (signal) => {
    const snapshot: AISegment[] = [];
    if (tab !== "ask" || !library) {
      setMessage("Preparing transcript…");
      for (let index = 0; index < segments.length; index++) {
        if (index % 256 === 0 && segments.length > 256) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          signal.throwIfAborted();
        }
        const segment = segments[index];
        snapshot.push({ id: segment.id, offset: segment.offset, text: segment.text, timestamp: model.timestamp(segment) ?? undefined });
      }
    }
    if (tab === "notes") {
      const notes = await generateMeetingNotes(options, snapshot, signal, setMessage);
      if (signal.aborted) return;
      const cite = (items: { text: string; sources: AISource[] }[]) => items.map((item) => `- ${item.text}${item.sources.length ? ` [${item.sources.map((s) => s.timestamp ?? clock(s.offset)).join(", ")}]` : ""}`).join("\n") || "- None stated.";
      setDraft(`# ${model.title || "Transcript"} — meeting notes\n\n## Summary\n${cite(notes.summary)}\n\n## Decisions\n${cite(notes.decisions)}\n\n## Action items\n${cite(notes.actions.map((a) => ({ ...a, text: `${a.text} (Owner: ${a.owner || "not stated"}; Due: ${a.due || "not stated"})` })))}`);
      setSources([...notes.summary, ...notes.decisions, ...notes.actions].flatMap((item) => item.sources));
    } else if (tab === "ask") {
      const answer = library
        ? await askLibrary(options, model.saveFolder, question, signal, setMessage)
        : await askTranscript(options, snapshot, question, signal);
      if (signal.aborted) return;
      setDraft(answer.text); setSources(answer.sources);
    } else if (tab === "rewrite") {
      const text = await transformTranscript(options, snapshot, rewriteMode, settings.aiTranslationLanguage, signal, setMessage);
      if (!signal.aborted) { setDraft(text); setSources([]); }
    }
  });

  const identifySpeakers = () => void run(async (signal) => {
    if (!isTauri) throw new Error("Speaker analysis requires the desktop app, Python, and local diarization models. See the setup instructions in README.");
    const { invoke } = await import("@tauri-apps/api/core");
    if (signal.aborted) return;
    const requestId = crypto.randomUUID();
    speakerRequest.current = requestId;
    let result: { segments: SpeakerTurn[] };
    try {
      result = await invoke<{ segments: SpeakerTurn[] }>("diarize_audio", { options: {
        requestId, audioPath, pythonPath: settings.diarizationPython, modelFolder: settings.diarizationModelFolder,
        speakers: settings.diarizationSpeakers,
      } });
    } finally { if (speakerRequest.current === requestId) speakerRequest.current = null; }
    if (signal.aborted) return;
    setTurns(result.segments); setSpeakerNames({});
    speakersEditedManually.current = false;
    setDraft(speakerTranscript(result.segments, {}));
    setMessage(`${new Set(result.segments.map((turn) => turn.speaker)).size} speakers found. Labels are estimates; review the timing and names.`);
  });

  const speakerTranscript = (labels: SpeakerTurn[], names: Record<string, string>) => segments.map((segment, index) => {
    // Live timestamps are emitted at phrase completion; imported timestamps mark phrase starts.
    const start = model.source.kind === "live" ? segments[index - 1]?.offset ?? 0 : segment.offset;
    const end = model.source.kind === "live" ? segment.offset : model.segments[index].end ?? model.segments[index + 1]?.offset ?? labels.at(-1)?.end ?? segment.offset + 1;
    const overlaps = new Map<string, number>();
    labels.forEach((turn) => {
      const overlap = Math.max(0, Math.min(end, turn.end) - Math.max(start, turn.start));
      overlaps.set(turn.speaker, (overlaps.get(turn.speaker) ?? 0) + overlap);
    });
    const match = [...overlaps.entries()].sort((a, b) => b[1] - a[1])[0];
    const speaker = match && match[1] > 0 ? names[match[0]] || match[0] : "Unknown speaker";
    return `[${clock(segment.offset)}] ${speaker}: ${segment.text}`;
  }).join("\n\n");

  const save = () => void run(async () => {
    const suffix = tab === "notes" ? "notes" : tab === "ask" ? "answer" : tab === "speakers" ? "speakers" : rewriteMode;
    const baseName = TranscriptionModel.fileName(model.title || "Transcript");
    const path = await backend.saveDialog({ defaultPath: `${model.saveFolder}\\${baseName}-${suffix}.txt`, filters: [{ name: "Text", extensions: ["txt"] }] });
    if (!path) return;
    const samePath = (value: string) => value.replace(/\//g, "\\").toLowerCase();
    const openedPath = model.source.kind === "text" ? model.source.path : null;
    if ((model.savedPath && samePath(path) === samePath(model.savedPath)) || (openedPath && samePath(path) === samePath(openedPath))) {
      throw new Error("Choose a separate file to keep the original transcript.");
    }
    await backend.writeText(path, draft.replace(/\r?\n/g, "\r\n"));
    if (tab === "speakers" && turns.length) await backend.writeText(`${path}.speakers.json`, JSON.stringify({ version: 1, segments: turns, names: speakerNames }, null, 2));
    setMessage("Saved.");
  });

  const changeTab = (next: Tab) => {
    if (busy) return;
    documents.current[tab] = { draft, sources };
    setTab(next); setDraft(documents.current[next]?.draft ?? ""); setSources(documents.current[next]?.sources ?? []);
    setError(""); setMessage("");
    body.current?.scrollTo({ top: 0, behavior: "instant" });
  };
  const uniqueSources = [...new Map(sources.map((s) => [`${s.path || ""}:${s.segmentId}`, s])).values()];
  const canGenerate = ready && !!settings.ollamaModel && (tab === "ask" ? !!question.trim() && (!library || !!settings.ollamaEmbeddingModel) : segments.length > 0);

  if (!open) return null;

  return <div className="scrim centered local-ai-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={dialog} className="sheet local-ai-sheet" role="dialog" aria-modal="true" aria-labelledby="local-ai-title" tabIndex={-1}
         onKeyDown={(event) => {
           event.stopPropagation();
           if (event.key === "Escape") { event.preventDefault(); if (busy) cancel(); else onClose(); }
           if (event.key === "Tab") {
             const fields = Array.from(dialog.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary'))
               .filter((field) => field.getClientRects().length > 0);
             const first = fields[0], last = fields.at(-1);
             if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
             else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
           }
         }}>
      <div className="sheet-header"><Sparkles size={26} color="var(--accent)" /><div><h2 id="local-ai-title">Local AI</h2><span className="caption secondary">Works on this computer with your local models</span></div>
        <button className="plain-button ai-close" onClick={() => { cancel(); onClose(); }} aria-label="Close Local AI"><X size={18} /></button></div>
      <div className="segmented ai-tabs" role="tablist" aria-label="AI tools">
        {([ ["notes", "Meeting notes"], ["ask", "Ask & search"], ["rewrite", "Rewrite"], ["speakers", "Speakers"] ] as const).map(([id, title]) => <button key={id} role="tab" aria-selected={tab === id} disabled={busy} className={tab === id ? "selected" : ""} onClick={() => changeTab(id)}>{title}</button>)}
      </div>
      <div className="ai-body" ref={body}>
      {!model.isIdle && <p className="ai-notice">Stop transcription or wait for the import to finish before running AI tools.</p>}
      {tab !== "speakers" && <details className="ai-setup" open={connectionOpen}
          onToggle={(event) => setConnectionOpen(event.currentTarget.open)}>
        <summary title={`Ollama connection · ${settings.ollamaModel || "set up a local model"}`}>Ollama connection {settings.ollamaModel ? `· ${settings.ollamaModel}` : "· set up a local model"}</summary>
        <div className="ai-setup-fields">
        <label>Local server<input value={settings.ollamaEndpoint} disabled={busy} onChange={(e) => model.set("ollamaEndpoint", e.target.value)} placeholder="http://127.0.0.1:11434" /></label>
        <label>Chat model<input list="local-ai-models" value={settings.ollamaModel} disabled={busy} onChange={(e) => model.set("ollamaModel", e.target.value)} placeholder="Name of a downloaded chat model" /></label>
        <label>Embedding model<input list="local-ai-models" value={settings.ollamaEmbeddingModel} disabled={busy} onChange={(e) => model.set("ollamaEmbeddingModel", e.target.value)} placeholder="For searching the saved transcript folder" /></label>
        <datalist id="local-ai-models">{models.map((entry) => <option key={entry.name} value={entry.name} />)}</datalist>
        <button className="glass-button small" disabled={busy} onClick={connect}><RefreshCw size={12} />Check connection & models</button>
        <p className="caption secondary">Install Ollama and download models once. Only models stored locally are accepted. Library search indexes text in your selected transcript folder.</p>
        </div>
      </details>}
      {tab === "notes" && <p className="secondary">Create a summary, decisions, and action items with references to the transcript. Unstated owners and deadlines stay blank.</p>}
      {tab === "ask" && <div className="ai-fields"><label>Your question<input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="What did we decide about the release?" disabled={busy} /></label><label className="ai-check"><input type="checkbox" checked={library} onChange={(e) => setLibrary(e.target.checked)} disabled={busy} />Search the saved transcript folder with local embeddings</label></div>}
      {tab === "rewrite" && <div className="ai-fields"><label>Task<select value={rewriteMode} onChange={(e) => setRewriteMode(e.target.value as typeof rewriteMode)} disabled={busy}><option value="cleanup">Clean up filler words and punctuation</option><option value="translate">Translate</option></select></label>{rewriteMode === "translate" && <label>Translate into<input value={settings.aiTranslationLanguage} onChange={(e) => model.set("aiTranslationLanguage", e.target.value)} disabled={busy} /></label>}<span className="caption secondary">Review the editable draft before sharing. Your original transcript stays intact.</span></div>}
      {tab === "speakers" && <div className="ai-fields">
        <p className="secondary">Identify who spoke when, then match speakers to transcript timestamps. Choose the same recording that produced this transcript. Live sessions need Save Audio enabled before recording.</p>
        <label>Audio recording<div className="ai-inline"><input aria-label="Audio recording" value={audioPath} onChange={(e) => setAudioPath(e.target.value)} disabled={busy} /><button className="glass-button" disabled={busy} onClick={async () => { const path = await backend.openFileDialog({ filters: [{ name: "Audio & video", extensions: ["wav", "m4a", "mp3", "flac", "ogg", "mp4", "mov"] }] }); if (path) setAudioPath(path); }}>Choose…</button></div></label>
        <label>Python executable<input value={settings.diarizationPython} onChange={(e) => model.set("diarizationPython", e.target.value)} disabled={busy} /></label>
        <label>Local speaker models<div className="ai-inline"><input aria-label="Local speaker models" value={settings.diarizationModelFolder} onChange={(e) => model.set("diarizationModelFolder", e.target.value)} placeholder="Folder containing segmentation.onnx and embedding.onnx" disabled={busy} /><button className="glass-button" disabled={busy} onClick={async () => { const path = await backend.chooseFolder(settings.diarizationModelFolder); if (path) model.set("diarizationModelFolder", path); }}>Choose…</button></div></label>
        <label>Number of speakers (0 = automatic)<input type="number" min={0} max={32} value={settings.diarizationSpeakers} disabled={busy} onChange={(e) => model.set("diarizationSpeakers", Math.max(0, Math.min(32, Math.floor(Number(e.target.value) || 0))))} /></label>
        <span className="caption secondary">Requires Python packages sherpa-onnx, numpy, soundfile and local ONNX models. M4A/video also needs FFmpeg. See README for setup.</span>
        {turns.length > 0 && <div className="ai-speaker-names">{[...new Set(turns.map((s) => s.speaker))].map((speaker) => <label key={speaker}>{speaker}<input value={speakerNames[speaker] ?? speaker} onChange={(e) => {
          const previousName = speakerNames[speaker] || speaker;
          const nextName = e.target.value;
          const names = { ...speakerNames, [speaker]: nextName };
          setSpeakerNames(names);
          if (speakersEditedManually.current) {
            const escaped = previousName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            setDraft((current) => current.replace(new RegExp(`(\\[[^\\]]+\\]\\s+)${escaped}(:)`, "g"), `$1${nextName || speaker}$2`));
          } else {
            setDraft(speakerTranscript(turns, names));
          }
        }} /></label>)}</div>}
      </div>}
      {error && <p role="alert" className="ai-error">{error}</p>}
      {draft && <><label className="ai-result-label">Editable result<textarea className="ai-result" value={draft} onChange={(e) => { if (tab === "speakers") speakersEditedManually.current = true; setDraft(e.target.value); }} disabled={busy} spellCheck /></label>
        {uniqueSources.length > 0 && <div className="ai-sources" aria-label="Transcript references">{uniqueSources.map((source) => <button className="glass-button small" key={`${source.path}:${source.segmentId}`} title={source.text} onClick={() => onSource(source)}>{source.title ? `${source.title} · ` : ""}{source.timestamp ?? clock(source.offset)}</button>)}</div>}
        <div className="sheet-buttons"><button className="glass-button" onClick={() => void backend.copyText(draft).then(() => setMessage("Copied.")).catch((reason) => setError(String(reason)))}><Copy size={14} />Copy</button><button className="glass-button" disabled={busy} onClick={save}><FileDown size={14} />Save result…</button></div></>}
      </div>
      <div className="ai-run"><button className="glass-button prominent" disabled={tab === "speakers" ? !ready || !audioPath || !settings.diarizationModelFolder || !segments.length : !canGenerate} onClick={tab === "speakers" ? identifySpeakers : generate}>{busy ? <LoaderCircle size={14} className="spinning" /> : <Sparkles size={14} />}{tab === "notes" ? "Generate notes" : tab === "ask" ? "Ask" : tab === "rewrite" ? "Create draft" : "Identify speakers"}</button>{busy && <button className="glass-button" onClick={cancel}>Cancel</button>}<span role="status" className="caption secondary">{busy ? message || "Working locally…" : message}</span></div>
    </div>
  </div>;
}
