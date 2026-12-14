<p align="center"><img src="public/icon.png" width="112" alt="Transcriber"></p>

# Transcriber for Windows

Transcribes whatever your PC is playing (calls, videos, podcasts), a microphone, recorded audio files and YouTube videos. Speech recognition runs on your PC with [Whisper](https://github.com/ggerganov/whisper.cpp), so audio never leaves the computer. It also turns a voiceover into word-timed subtitles for video editors.

It's the Windows version of [Transcriber for Mac](https://github.com/duck28/transcriber-for-mac) and looks and works the same way.

Open an existing plain-text or Markdown transcript from **Import → Open Transcript**, drop it into the window, or single-click it in the transcript sidebar. The Local AI panel can use the open text with a local Ollama model. Enable **System tray** in Settings to keep Transcriber running when you close the window, with controls to show it, open a transcript, start or stop transcription, or quit.

## Features

- **Sources:** system audio (WASAPI loopback) or any microphone or audio interface.
- **Read while transcribing:** scroll back without new text pulling you to the bottom. Scroll to the end or click **Latest** to follow new text again.
- **Settings stay in the app:** the toolbar button or Ctrl+, opens a bounded panel inside the main window. Settings and Local AI scroll internally, keeping controls on screen as options expand.
- **Files and YouTube:** import audio and video files, or a YouTube video (its captions, or its audio transcribed on your PC).
- **Narrator mode:** turns a voiceover into subtitles timed to each word, exported as SubRip (`.srt`), WebVTT (`.vtt`) or Final Cut Pro XML (`.fcpxml`, which DaVinci Resolve imports too).
- **Transcripts folder:** a sidebar with the save folder: make folders, rename, move and delete transcripts.
- **Auto-save** after every segment, **Save Audio** as a `.wav` next to the transcript, and a warning before closing with unsaved work.
- **Whisper models:** *Large v3 Turbo – fast* (≈ 550 MB, the default), full precision and smaller models, or a custom whisper.cpp model from Hugging Face. Models are downloaded once into `%APPDATA%\Transcriber\Whisper`; after that, transcription works offline. Expert options expose Whisper's decoding parameters.
- **Updates:** checks published stable releases on startup and shows a notice when a newer version is available. **Settings › Updates** offers **Check Now** and a startup-check toggle. **View Update** opens the release page with the Windows installer.

## Local AI tools

The **Local AI** toolbar button opens meeting notes, transcript questions, cleanup/translation, and speaker labels. Run these after recording or importing. Generated text is an editable draft with its own Copy/Save actions; the source transcript is kept intact. Notes and answers include references back to the source segments. Unstated action owners and deadlines remain unspecified.

For notes, questions, and rewriting, install [Ollama](https://ollama.com/download) and download a local chat model. For example:

```powershell
ollama pull qwen3:4b
ollama pull embeddinggemma
```

In **Local AI › Ollama connection**, check the connection and choose your downloaded chat model (`qwen3:4b` in this example). The optional embedding model (`embeddinggemma`) enables semantic questions over the selected transcript folder, including its subfolders. The local Ollama server normally listens at `http://127.0.0.1:11434`. Cloud models and remote endpoints are rejected. Downloads need internet access; inference does not. Model quality and available memory affect the results, so review drafts and their source references.

Add names, product names, and specialist terms under **Settings › Speech Recognition › Personal glossary** to guide the next recording or import.

### Speaker labels

Speaker analysis uses [sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/speaker-diarization/index.html) on the CPU, independently of Ollama. It identifies speaker turns from audio, then assigns the speaker with the greatest overlapping duration to each transcript segment. Long segments containing multiple speakers may need manual review. Labels are anonymous (`Speaker 1`, `Speaker 2`, …); edit their names in the Speakers tab.

1. Install Python and the optional packages: `python -m pip install -r scripts/requirements-diarization.txt`.
2. Download a [speaker segmentation model](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-segmentation-models), such as `sherpa-onnx-pyannote-segmentation-3-0`, and an [embedding model](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models), such as `3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx`. Put their ONNX files in one folder named **segmentation.onnx** and **embedding.onnx**. Models are never downloaded automatically.
3. In **Local AI › Speakers**, choose that folder and the Python executable. Choose the same audio file used to create the transcript. For live sessions, enable **Save Audio** before recording and choose the saved WAV afterward. FFmpeg on PATH enables M4A and video input when SoundFile cannot read the source.
4. Choose **Identify speakers**, review names, then **Save result**. The speaker transcript is saved separately, with a `.speakers.json` timing file beside it. Choose `0` speakers for automatic detection, or supply a known count.

The worker is bundled from `scripts/transcriber_diarize.py`; it uses only the selected local files. Cancel stops its process. Speaker analysis is bounded to keep unusually long recordings from consuming unlimited resources.

### Differences from the Mac app

| | Mac | Windows |
| --- | --- | --- |
| Speech | Apple Speech or Whisper (WhisperKit, Core ML) | Whisper only (whisper.cpp, Vulkan GPU or CPU) |
| Shortcuts | ⌘ | Ctrl (Ctrl+R start/stop, Ctrl+N new, Ctrl+O file, Ctrl+Shift+Y YouTube, Ctrl+Shift+N narrator mode, Ctrl+Shift+S save as, Ctrl+, settings) |
| Menus | Menu bar | No menu bar; Settings has a toolbar button |
| Save Audio | `.m4a` | `.wav` |
| Final Cut Pro | Export and *Open in Final Cut Pro* | Export only |
| yt-dlp | Homebrew, pip | PATH, winget, Scoop, Chocolatey and pip locations (`winget install yt-dlp.yt-dlp`) |

## Download and install

Requires Windows 10 or 11 (64-bit) with the WebView2 runtime, which Windows 11 already has (the installer adds it on Windows 10 if needed).

Download **Transcriber_<version>_x64-setup.exe** from the [latest release](https://github.com/duck28/transcriber-for-windows/releases/latest). This is the single Windows installer. It installs for your user account without administrator rights.

The installer includes Vulkan support for Intel, AMD and NVIDIA graphics cards, plus the Vulkan loader. Under **Settings › Speech Recognition › Transcription processor**, **GPU when available** tries the GPU and falls back to the CPU if initialization fails. Choose **CPU** to explicitly disable GPU use. Changing this setting reloads the model for the next transcription. There is no separate CPU or GPU download.

### The installers are not code-signed

The installers aren't signed with a code-signing certificate, so Windows doesn't know who published them:

- Your browser may say the file *isn't commonly downloaded*. In Edge, choose **⋯ › Keep**, then **Show more › Keep anyway**.
- When you run it, Microsoft Defender SmartScreen shows **Windows protected your PC**. Click **More info**, then **Run anyway**.

### Verify a download

Every release file is attested by the GitHub Actions run that built it ([build provenance](https://docs.github.com/actions/security-for-github-actions/using-artifact-attestations)). With the [GitHub CLI](https://cli.github.com):

```powershell
gh attestation verify Transcriber_1.4.1_x64-setup.exe --repo duck28/transcriber-for-windows
```

## Build from source

Built with [Tauri 2](https://tauri.app): a Rust backend (`src-tauri/`) and a React interface (`src/`) that reproduces the Mac app's look (Inter in place of SF Pro, Lucide in place of SF Symbols).

Needs Node.js 22+, Rust, the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) (Microsoft C++ Build Tools, WebView2), CMake and LLVM (for whisper.cpp). For GPU acceleration, also install the [Vulkan SDK](https://vulkan.lunarg.com/sdk/home#windows).

```powershell
npm install
npx tauri build --features vulkan   # development build; CPU fallback is included
```

The equivalent shortcuts are `npm run tauri:build:gpu`, `npm run tauri:build:cpu`, and `npm run tauri:dev:gpu` for GPU-enabled development.

The installers end up in `src-tauri/target/release/bundle/` (`nsis/*.exe`).

If the GPU build stops in `whisper-rs-sys` with *No CMAKE_C_COMPILER could be found* or *C1041: cannot open program database*, the build folder is too deep for Windows' 260-character path limit (whisper.cpp builds its Vulkan shader generator several folders down). Build into a short folder instead, for example `$env:CARGO_TARGET_DIR = "C:\t"`; the installers then end up in `C:\t\release\bundle\`.

- `npx tauri dev` runs the app with live reload.
- `npm run dev` opens the interface in a browser with a simulated backend (sample transcription, fake files and devices), which is enough to work on the design, also on a Mac. `http://localhost:1420/#settings` opens the in-app Settings panel.
- `cargo test` (in `src-tauri/`) runs the unit tests.
- `npx playwright install chromium`, then `npm run test:ui`, runs transcript scrolling regressions in browser preview. Speech hardware and a Whisper model are not required.
- The [build workflow](.github/workflows/build.yml) builds the unified installer for every push to `main` and every pull request.
- `src-tauri/.cargo/config.toml` passes `/O2` to the MSVC compiler through `CL`, because otherwise whisper.cpp is built without optimization and runs many times slower.

## Releasing

1. Set the same new version (for example `1.3.1`) in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and build once so `Cargo.lock` and `package-lock.json` follow.
2. Commit, then push a tag that matches the version with a `v` in front:
   ```powershell
   git tag v1.3.1; git push origin v1.3.1
   ```
3. The [release workflow](.github/workflows/release.yml) checks that the tag matches all three versions, builds the unified Windows installer on Windows runners, attests them, and creates a **draft** release. Review it on GitHub and publish it.

## Code

| Part | File |
| --- | --- |
| App state | `src/model/TranscriptionModel.ts` |
| Whisper (whisper.cpp) | `src-tauri/src/whisper.rs` |
| Live transcription | `src-tauri/src/live.rs` |
| Audio files (Symphonia) | `src-tauri/src/file.rs` |
| System audio and microphones (WASAPI) | `src-tauri/src/audio.rs` |
| YouTube (yt-dlp) | `src-tauri/src/youtube.rs` |
| Transcript folder | `src-tauri/src/library.rs`, `src/model/library.ts`, `src/ui/Sidebar.tsx` |
| Subtitles (SRT, WebVTT, FCPXML) | `src/model/subtitles.ts` |
| Interface | `src/ui/` and `src/styles.css` |
| Local AI | `src/model/ai.ts`, `src/ui/LocalAISheet.tsx`, `src-tauri/src/ai.rs` |
| Speaker labels | `src-tauri/src/diarization.rs`, `scripts/transcriber_diarize.py` |
| Update checks | `src/model/updater.ts`, `src/ui/Updates.tsx`, `src-tauri/src/updater.rs` |

## License

[MIT](LICENSE)

The release workflow additionally stages the Vulkan loader and uses `src-tauri/tauri.release.conf.json` to include it and its license. CI installs the resulting EXE and checks that the installed app starts before uploading the installer.
