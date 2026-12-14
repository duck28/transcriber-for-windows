import { ChevronsUpDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { backend } from "../model/backend";
import { useModel } from "../model/TranscriptionModel";
import {
  APPEARANCES, DEFAULT_WHISPER_PARAMETERS, DEFAULT_WHISPER_REPO,
  WHISPER_MODELS, type Settings, type WhisperParameters,
} from "../model/settings";
import { FRAME_RATES, SUBTITLE_STYLES } from "../model/subtitles";
import { item, MenuButton } from "./Menu";
import { YTDLPStatus } from "./Pieces";
import { UpdateSettings } from "./Updates";

/** Settings live in the main window and share the observable transcription model. */
export function SettingsView() {
  const model = useModel();
  const { settings } = model;
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    root.current?.focus({ preventScroll: true });
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Menus handle their keys during capture. Their Escape must not also close Settings.
      if (event.defaultPrevented) return;
      const menuOpen = document.querySelector('[role="menu"]') !== null;
      if ((event.key === "Escape" && !menuOpen) || (event.ctrlKey && event.key.toLowerCase() === "w")) {
        event.preventDefault(); model.closeSettings(); return;
      }
      if (menuOpen || event.key !== "Tab") return;
      const fields = Array.from(root.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary'))
        .filter((element) => element.getClientRects().length > 0);
      const first = fields[0], last = fields.at(-1);
      const outside = !root.current!.contains(document.activeElement);
      if (event.shiftKey && (outside || document.activeElement === first || document.activeElement === root.current)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (outside || document.activeElement === last)) {
        event.preventDefault(); first?.focus();
      }
    };
    // Keep dismissal working if a focused control becomes disabled while a model loads.
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [model]);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => model.set(key, value);
  const setParameter = <K extends keyof WhisperParameters>(key: K, value: WhisperParameters[K]) =>
    set("whisperParameters", { ...settings.whisperParameters, [key]: value });
  const parameters = settings.whisperParameters;

  const isIdle = model.isIdle;
  const saveFolder = model.saveFolder;
  const whisperModel = WHISPER_MODELS.find((m) => m.id === settings.whisperModel) ?? WHISPER_MODELS[0];

  return (
    <div className="scrim settings-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) model.closeSettings(); }}>
      <section className="sheet settings-sheet" ref={root} role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1}>
      <header className="settings-header"><h2 id="settings-title">Settings</h2><button className="glass-button" onClick={model.closeSettings}>Done</button></header>
      <div className="form settings-body">
        <div className="form-box">
          <Row label="Appearance">
            <Segmented value={settings.appearance} options={APPEARANCES} onChange={(v) => set("appearance", v)} />
          </Row>
          <Row label="System tray">
            <label><input type="checkbox" checked={settings.showsTray} onChange={(event) => set("showsTray", event.target.checked)} /> Show Transcriber in the system tray</label>
          </Row>
          <Footnote>Keep Transcriber running when you close its window. Use the tray menu to open a transcript, start or stop recording, or quit.</Footnote>
        </div>

        <Section title="Speech Recognition" disabled={!isIdle}>
          <Row label="Transcription processor">
            <Segmented value={settings.acceleration} options={[{ id: "auto", title: "GPU when available" }, { id: "cpu", title: "CPU" }]} onChange={(v) => set("acceleration", v)} />
          </Row>
          <Footnote>{model.gpuSupported ? "This build supports Vulkan GPU acceleration (Intel, AMD, NVIDIA). GPU mode falls back to the CPU if initialization fails. Changing processors reloads the model." : "This is a CPU-only build. Install the GPU variant to enable Vulkan acceleration."}</Footnote>
          <Row label="Whisper model">
            <PopUp value={whisperModel.title} entries={WHISPER_MODELS.map((m) => ({
              title: m.title, checked: m.id === settings.whisperModel, action: () => set("whisperModel", m.id),
            }))} disabled={!isIdle} />
          </Row>
          {settings.whisperModel === "custom" && (
            <>
              <Row label="Hugging Face repository">
                <TextField value={settings.whisperCustomRepo} placeholder={DEFAULT_WHISPER_REPO} disabled={!isIdle}
                           onChange={(v) => set("whisperCustomRepo", v)} />
              </Row>
              <Row label="Model file">
                <TextField value={settings.whisperCustomFile} placeholder="ggml-large-v3-turbo.bin" disabled={!isIdle}
                           onChange={(v) => set("whisperCustomFile", v)} />
              </Row>
            </>
          )}
          <Row label="Status">
            <span className="secondary">{model.isWhisperModelDownloaded ? "On this PC" : "Not downloaded"}</span>
            {!model.isWhisperModelDownloaded && (
              <button className="plain-button" disabled={!isIdle || !model.whisperModelSource}
                      onClick={model.downloadWhisperModel}>Download</button>
            )}
            <button className="plain-button" onClick={async () => backend.openPath(await backend.modelsFolder())}>
              Show in Explorer
            </button>
          </Row>
          <Footnote>
            Whisper runs on this PC and understands Swiss German and other dialects, writing them as Standard German (with
            Swiss spelling when German (Switzerland) is selected). The model is downloaded once. “Fast” is about twice as
            quick as full precision with nearly the same accuracy.
          </Footnote>
          <Row label="Personal glossary">
            <TextField value={settings.recognitionGlossary} placeholder="Names, projects, technical terms…" disabled={!isIdle}
                       onChange={(v) => set("recognitionGlossary", v)} />
          </Row>
          <Footnote>Names and specialist terms guide recognition for the next recording or import. They are hints, so review their spelling in the transcript.</Footnote>
        </Section>

        <Section title="Local AI">
          <Row label="Ollama server"><TextField value={settings.ollamaEndpoint} placeholder="http://127.0.0.1:11434" onChange={(v) => set("ollamaEndpoint", v)} /></Row>
          <Row label="Chat model"><TextField value={settings.ollamaModel} placeholder="Downloaded Ollama model name" onChange={(v) => set("ollamaModel", v)} /></Row>
          <Row label="Embedding model"><TextField value={settings.ollamaEmbeddingModel} placeholder="For searching saved transcripts" onChange={(v) => set("ollamaEmbeddingModel", v)} /></Row>
          <Footnote>Use the Local AI button in the main window for meeting notes, questions, cleanup, translation, and speaker labels. Install Ollama and download models once; processing uses local models on this computer.</Footnote>
        </Section>

        <Section title="Expert Options">
          <Row label="Change transcription parameters">
            <Switch on={settings.expertOptions} onChange={(v) => set("expertOptions", v)} />
          </Row>
          {settings.expertOptions && (
            <>
              <Row label="Beam size">
                <NumberField value={parameters.beamSize} min={1} max={8} step={1}
                             onChange={(v) => setParameter("beamSize", Math.round(v))} />
              </Row>
              <Row label="Temperature">
                <NumberField value={parameters.temperature} min={0} max={1} step={0.1}
                             onChange={(v) => setParameter("temperature", v)} />
              </Row>
              <Row label="Temperature increase on retry">
                <NumberField value={parameters.temperatureIncrement} min={0} max={1} step={0.1}
                             onChange={(v) => setParameter("temperatureIncrement", v)} />
              </Row>
              <Row label="Entropy threshold">
                <NumberField value={parameters.entropyThreshold} min={0} max={10} step={0.1}
                             onChange={(v) => setParameter("entropyThreshold", v)} />
              </Row>
              <Row label="Log probability threshold">
                <NumberField value={parameters.logProbThreshold} min={-10} max={0} step={0.1}
                             onChange={(v) => setParameter("logProbThreshold", v)} />
              </Row>
              <Row label="No-speech threshold">
                <NumberField value={parameters.noSpeechThreshold} min={0} max={1} step={0.05}
                             onChange={(v) => setParameter("noSpeechThreshold", v)} />
              </Row>
              <Row label="Suppress blank output">
                <Switch on={parameters.suppressBlank} onChange={(v) => setParameter("suppressBlank", v)} />
              </Row>
              <Row label="Suppress non-speech tokens">
                <Switch on={parameters.suppressNonSpeech} onChange={(v) => setParameter("suppressNonSpeech", v)} />
              </Row>
              <Row label="CPU threads (0 = automatic)">
                <NumberField value={parameters.threads} min={0} max={64} step={1}
                             onChange={(v) => setParameter("threads", Math.round(v))} />
              </Row>
              <Row label="Pause that ends a phrase (seconds)">
                <NumberField value={parameters.pauseInterval} min={0.2} max={5} step={0.1}
                             onChange={(v) => setParameter("pauseInterval", v)} />
              </Row>
              <Row label="Longest phrase (seconds)">
                <NumberField value={parameters.maxPhraseDuration} min={5} max={28} step={1}
                             onChange={(v) => setParameter("maxPhraseDuration", v)} />
              </Row>
              <Row label="Silence level">
                <NumberField value={parameters.speechLevel} min={0} max={0.1} step={0.001}
                             onChange={(v) => setParameter("speechLevel", v)} />
              </Row>
              <Row label="Fast live previews">
                <Switch on={parameters.fastPreviews} onChange={(v) => setParameter("fastPreviews", v)} />
              </Row>
              <Row label="Defaults">
                <button className="plain-button"
                        onClick={() => set("whisperParameters", DEFAULT_WHISPER_PARAMETERS)}>Restore Defaults</button>
              </Row>
            </>
          )}
          <Footnote>
            {settings.expertOptions
              ? "The defaults match Transcriber for Mac. A failed decoding is retried at a higher temperature when the " +
                "text repeats itself (entropy) or Whisper is unsure (log probability). Phrase and silence settings apply " +
                "to live transcription; fast previews only affect the text shown while someone is still talking. " +
                "Changes apply to the next transcription."
              : "Transcriber uses the same Whisper parameters as on the Mac. Turn this on to fine-tune them."}
          </Footnote>
        </Section>

        <Section title="Saving">
          <Row label="Save transcripts automatically">
            <Switch on={settings.autosave} onChange={(v) => set("autosave", v)} />
          </Row>
          <Row label="Save audio next to the transcript">
            <Switch on={settings.recordAudio} onChange={(v) => set("recordAudio", v)} />
          </Row>
          <Row label="Folder">
            <span className="path" title={saveFolder}>{saveFolder}</span>
            <button className="plain-button" onClick={async () => {
              const folder = await backend.chooseFolder(saveFolder);
              if (folder) set("saveFolder", folder);
            }}>Choose…</button>
          </Row>
        </Section>

        <Section title="Narrator Mode">
          <Row label="Subtitles">
            <PopUp value={SUBTITLE_STYLES.find((s) => s.id === settings.subtitleStyle)!.title}
                   entries={SUBTITLE_STYLES.map((s) => ({
                     title: s.title, checked: s.id === settings.subtitleStyle, action: () => set("subtitleStyle", s.id),
                   }))} />
          </Row>
          <Row label="Final Cut Pro frame rate">
            <PopUp value={`${settings.frameRate} fps`} entries={FRAME_RATES.map((rate) => ({
              title: `${rate} fps`, checked: rate === settings.frameRate, action: () => set("frameRate", rate),
            }))} />
          </Row>
          <Footnote>
            Subtitles are saved as an .srt file next to the transcript. Changing the style re-flows the current subtitles.
          </Footnote>
        </Section>

        <Section title="YouTube">
          <Row label="yt-dlp location">
            <TextField value={settings.ytDLPPath} placeholder="Find automatically" onChange={(v) => set("ytDLPPath", v)} />
          </Row>
          <div className="form-row stacked">
            <YTDLPStatus tool={model.ytDLP} isChecking={model.isCheckingYTDLP}
                         installCommand={model.ytDLPInstallCommand} />
          </div>
        </Section>
        <UpdateSettings />
      </div>
      </section>
    </div>
  );
}

function Section({ title, children, disabled }: { title: string; children: ReactNode; disabled?: boolean }) {
  return (
    <section className={`form-section${disabled ? " disabled-section" : ""}`}>
      <h3>{title}</h3>
      <fieldset className="form-box" disabled={disabled}>{children}</fieldset>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="form-row">
      <span>{label}</span>
      <span className="value">{children}</span>
    </div>
  );
}

function Footnote({ children }: { children: ReactNode }) {
  return <div className="form-row footnote caption">{children}</div>;
}

function Switch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <button role="switch" aria-checked={on} className={`switch${on ? " on" : ""}`} onClick={() => onChange(!on)} />;
}

function Segmented<T extends string>({ value, options, onChange }: {
  value: T;
  options: { id: T; title: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((option) => (
        <button key={option.id} role="radio" aria-checked={option.id === value}
                className={option.id === value ? "selected" : ""} onClick={() => onChange(option.id)}>
          {option.title}
        </button>
      ))}
    </div>
  );
}

function PopUp({ value, entries, disabled }: {
  value: string;
  entries: { title: string; checked: boolean; action: () => void }[];
  disabled?: boolean;
}) {
  return (
    <MenuButton className="popup" disabled={disabled}
                label={<><span>{value}</span><span className="chevrons"><ChevronsUpDown size={11} strokeWidth={2.5} /></span></>}
                entries={() => entries.map((e) => item(e.title, e.action, { checked: e.checked }))} />
  );
}

/** A number field that stores its value as you type, once it's a number within `min`...`max`. */
function NumberField({ value, min, max, step, onChange }: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  // The typed text is kept separately, so half-typed numbers such as "-" or "0." aren't replaced.
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <input className="form-input number-input" type="number" value={text} min={min} max={max} step={step}
                onChange={(e) => {
                  setText(e.target.value);
                  const number = e.target.valueAsNumber;
                  if (Number.isFinite(number) && number >= min && number <= max) onChange(number);
                }}
                onBlur={() => setText(String(value))} />;
}

/** A text field that stores its value as you type. */
function TextField({ value, placeholder, onChange, disabled }: {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return <input className="form-input" value={value} placeholder={placeholder} disabled={disabled} spellCheck={false}
                onChange={(e) => onChange(e.target.value)} />;
}
