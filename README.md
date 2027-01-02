<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" alt="Transcriber for Windows">
  <h1>Transcriber for Windows</h1>
  <p>On-device Windows transcription for system audio, microphones, audio/video files, and YouTube videos powered by Whisper (Vulkan GPU + CPU), with word-timed subtitles and local AI tools.</p>
</p>

<p align="center">
  <a href="https://github.com/duck28/transcriber-for-windows/releases/latest"><img src="https://img.shields.io/github/v/release/duck28/transcriber-for-windows?style=flat-square" alt="Latest Release"></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License"></a>
  <a href="https://transcriber.rollando.dev"><img src="https://img.shields.io/badge/Website-transcriber.rollando.dev-3f6e8c?style=flat-square" alt="Website"></a>
  <a href="https://github.com/duck28/transcriber-for-windows/wiki"><img src="https://img.shields.io/badge/Docs-Wiki-5c6bc0?style=flat-square" alt="Wiki Docs"></a>
</p>

<p align="center">
  <a href="https://github.com/sponsors/duck28"><img src="https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="GitHub Sponsors"></a>
  <a href="https://buymeacoffee.com/rollando"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" alt="Buy Me a Coffee"></a>
</p>

<p align="center"><img src="assets/demo.gif" alt="Transcriber for Windows demo" width="840" /></p>

## What is Transcriber for Windows?

**Transcriber for Windows** transcribes whatever your PC is playing (calls, meetings, videos, podcasts), any microphone, recorded audio/video files, or YouTube videos — running speech recognition 100% locally with [whisper.cpp](https://github.com/ggerganov/whisper.cpp) so your audio never leaves your computer.

It is the Windows counterpart to **[Transcriber for Mac](https://github.com/duck28/transcriber-for-mac)** and looks and works the same way.

## Key Features

- **System Audio & Microphones:** Captures Windows system audio (WASAPI loopback) or any microphone or audio interface.
- **On-Device Whisper with Vulkan GPU + CPU Fallback:** Single unified installer supporting Intel, AMD, and NVIDIA GPUs via Vulkan with automatic CPU fallback. Choose *Large v3 Turbo – fast* (default), full precision, smaller models, or custom Hugging Face `whisper.cpp` models, plus a personal recognition glossary.
- **Files & YouTube Imports:** Import audio and video files, or YouTube videos (captions or local audio transcription via `yt-dlp`). Optionally save recordings beside transcripts as `.wav`.
- **Narrator Mode & Subtitles:** Turns voiceovers into word-timed subtitles exported as **SubRip (`.srt`)**, **WebVTT (`.vtt`)**, or **Final Cut Pro XML (`.fcpxml`, compatible with DaVinci Resolve)**.
- **Local AI & Speaker Labels:** Connect to a local [Ollama](https://ollama.com/download) server (`127.0.0.1`) for source-referenced meeting notes, Q&A across a transcript or your entire transcripts folder, cleanup, and translation — plus optional local CPU speaker diarization via `sherpa-onnx`.
- **Transcript Folder Sidebar, Auto-Save & System Tray:** Organize and open `.txt`/`.md` transcripts in the sidebar, read back without losing scroll position, auto-save every segment, and optionally minimize to the Windows system tray.

## Download & Install

Requires **Windows 10 or 11 (64-bit)** (WebView2 is included on Windows 11 and added automatically on Windows 10 if needed).

1. Download `Transcriber_<version>_x64-setup.exe` from the [latest GitHub Release](https://github.com/duck28/transcriber-for-windows/releases/latest) (single unified installer with Vulkan GPU acceleration and CPU fallback; installs per-user without admin rights).
2. Run the installer and launch **Transcriber**.
3. Optionally verify build provenance with the GitHub CLI:
   ```powershell
   gh attestation verify Transcriber_<version>_x64-setup.exe --repo duck28/transcriber-for-windows
   ```

> **First-launch note (SmartScreen):** The installer is not code-signed yet. Your browser may prompt to **Keep anyway**, and Windows Defender SmartScreen may show **Windows protected your PC** — click **More info** → **Run anyway**.

## Documentation

Full technical documentation lives in the GitHub Wiki:

- [Wiki Home](https://github.com/duck28/transcriber-for-windows/wiki) — Overview and links
- [Architecture](https://github.com/duck28/transcriber-for-windows/wiki/Architecture) — Tauri v2 + `whisper.cpp`, WASAPI, Local AI, diarization, and Mac differences
- [Building from Source](https://github.com/duck28/transcriber-for-windows/wiki/Building-from-Source) — Prerequisites, Vulkan SDK setup, and installer builds
- [Development & Testing](https://github.com/duck28/transcriber-for-windows/wiki/Development-and-Testing) — Rust, Python, and Playwright tests, CI, and attested releases

## Support

If Transcriber saves you time on calls, videos, or notes, consider supporting its independent development:

- **GitHub Sponsors:** [github.com/sponsors/duck28](https://github.com/sponsors/duck28)
- **Buy Me a Coffee:** [buymeacoffee.com/rollando](https://buymeacoffee.com/rollando)

## License

Licensed under the [MIT License](LICENSE).
